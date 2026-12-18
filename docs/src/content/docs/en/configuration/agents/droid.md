---
title: Droid CLI / Factory setup and configuration
pageTitle: Droid CLI / Factory
eyebrow: Detailed configuration
lead: "Connect Droid CLI (Factory) to CCR. Droid is CLI-only; system-default scope also exposes CCR models to the Factory desktop app."
---

## Who this is for

Droid CLI is Factory's coding agent that reads custom models from a settings file. In CCR it is **CLI only**.

- **Only opened from CCR** writes a CCR-owned settings file and launches Droid with `droid --settings <file>`.
- **System default** merges CCR models into `~/.factory/settings.json`, so the Factory desktop app and directly launched `droid` also see them. User entries, preferences, and `trustedFolders` are preserved, and disabling the profile removes only CCR entries and restores the previous default model.

Use this page to route Droid CLI or the Factory desktop app to any CCR provider or Fusion model.

> New to CCR? Add a provider and model first. See [Add a provider](/en/guides/provider/) and the [Agent Config overview](/en/configuration/profiles/).

## Prerequisites

1. CCR Desktop is running with at least one provider + model configured.
2. Droid CLI is installed (available as `droid` on `PATH`).
3. You are on **Agent Config** and click **Add profile**.

## Create the profile

1. On **Agent Config**, click **Add profile** and choose **Droid CLI / Factory**.
2. Enter a **Config name** (for example `Droid - Work`).
3. Choose **Effect scope**: **Only opened from CCR** or **System default**.
4. Select a **Droid model**, and optionally trim the **Allowed model list**.
5. Leave advanced environment settings empty unless you have a specific local setup need.
6. **Save**, then copy and run the command from the profile card.

## Configuration reference

Droid is fixed to **CLI only**, so the entry mode is not editable. The fields you configure are:

| Field | How to set it | Effect |
| --- | --- | --- |
| Agent | Choose **Droid CLI / Factory** | Creates a Droid launch entry in CCR. |
| Config name | Free text, e.g. `Droid - Work` | Identifies the profile. CLI commands use `ccr "<name>"`. |
| Enabled | Toggle on/off | Disabled profiles are not applied and not offered as launch entries. |
| Effect scope | `Only opened from CCR` / `System default` | `Only opened from CCR` uses a CCR-managed settings file passed with `--settings`; `System default` merges CCR models into `~/.factory/settings.json` and restores the file when disabled. Only one enabled system-default Droid profile is allowed. |
| Droid model | A provider model or Fusion model | Default model Droid uses. |
| Allowed model list | One or more provider or Fusion models | Models written to Droid's custom model list; empty means every CCR model allowed for this profile. |
| Settings file | Path, default `~/.factory/settings.json` | Target file for the system-default scope. |
| Environment variables | Key/value rows | Optional advanced overrides, such as `CCR_DROID_BIN`; leave empty for normal use. |

Each profile gets its own CCR API key. CCR writes the key and the allowed models into its settings file (`customModels`, with `id` values prefixed `custom:ccr-`), using the CCR gateway URL, bearer authentication, and model context/output limits from the model metadata in CCR.

## Open and use

CLI command copied from the profile card:

```text
ccr "Droid - Work"
```

The wrapper launches `droid --settings <settings-file>` and passes extra arguments through, so `droid exec` works too:

```text
ccr "Droid - Work" exec -m <model-id> "Summarize this repository"
```

Interactive `droid` 1.35 reads its default model from the generated settings file; inside Droid, use `/model` to switch among the CCR models. With **System default**, the Factory desktop app receives the same models from `~/.factory/settings.json`.

## Multi-instance

Create separate Droid profiles when you want separate launch entries with different models or allowed model lists.

## Verify

1. Run `ccr "Droid - Work"` or the command copied from the profile card.
2. Send one message in Droid and confirm it replies.
3. Open **Request logs** in CCR and confirm the request passed through the gateway.
4. In Droid, open `/model` and confirm the CCR models appear.

## Common issues

- **Requests bypass CCR:** confirm the profile is **Enabled** and you launched through the CCR profile command; a directly launched Droid is unaffected unless the scope is **System default**.
- **`droid` not found:** make sure Droid CLI is installed and available from the same shell environment used to start CCR Desktop.
- **System default file is not valid JSON:** fix or remove `~/.factory/settings.json`, then save the profile again; CCR never overwrites an invalid file.
- **The model picker is too long:** limit the **Allowed model list** to the models you use.
