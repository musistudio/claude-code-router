---
title: DeepSeek Harness setup and configuration
pageTitle: DeepSeek Harness
eyebrow: Detailed configuration
lead: "Connect the official DeepSeek Harness CLI (dsh) to CCR. It is CLI-only and always scoped to CCR-launched sessions."
---

## Who this is for

DeepSeek Harness (`@deepseek-ai/dsh`, command `dsh`) is DeepSeek's official agent harness. In CCR it is **CLI only** and always uses **Only opened from CCR**.

CCR launches `dsh` with an isolated `DSH_HOME` under its profile directory and a generated `--patch` overlay. Your normal `~/.dsh` profiles, patches, sessions, and credentials are left untouched.

> New to CCR? Add a provider and model first. See [Add a provider](/en/guides/provider/) and the [Agent Config overview](/en/configuration/profiles/).

## Prerequisites

1. CCR Desktop is running with at least one provider and model configured.
2. DeepSeek Harness is installed and `dsh` is available on `PATH` (for example `npm install -g @deepseek-ai/dsh`).
3. Open **Agent Config** and click **Add profile**.

## Create the profile

1. On **Agent Config**, click **Add profile** and choose **DeepSeek Harness**.
2. Enter a **Config name** (for example `DeepSeek Harness - Work`).
3. Select a **DeepSeek model**. If left empty, CCR uses the first available model in the profile or its default enabled model.
4. Leave advanced environment settings empty unless you need local overrides such as `CCR_DEEPSEEK_BIN` to point at a specific `dsh` executable.
5. **Save**, then copy and run the command from the profile card.

## Launch and protocol

Running `ccr "<profile-name>"` from the CLI (or `ccr-app "<profile-name>"` from Desktop) starts `dsh web` by default with the CCR patch overlay.

To run a one-shot task, pass the shipped `headless` profile and the task:

```text
ccr "DeepSeek Harness - Work" headless "run the tests"
```

The generated overlay configures DSH's native `llm-pi-ai` custom provider with:

- `api: openai-completions`
- `baseURL`: CCR gateway `http://<gateway-host>:<gateway-port>/v1`, using `/v1/chat/completions`
- `apiKeyEnv: CCR_DEEPSEEK_API_KEY`, supplied by the CCR launcher wrapper instead of writing the key into a config file
- `agent-default-model` set to the selected CCR model, plus the allowed model list when configured

## Configuration reference

| Field | How to set it | Effect |
| --- | --- | --- |
| Agent | Choose **DeepSeek Harness** | Creates a DeepSeek Harness launch entry in CCR. |
| Config name | Free text, e.g. `DeepSeek Harness - Work` | Identifies the profile. |
| Enabled | Toggle on/off | Disabled profiles are not applied or launchable. |
| DeepSeek model | A provider model or Fusion model | The default model DSH starts with. |
| Available models | One or more provider/Fusion models | Models exposed on the DSH route. The default model is always included. |
| Environment variables | Key/value rows | Optional advanced overrides; `DSH_HOME` and `CCR_DEEPSEEK_API_KEY` are managed by CCR. |

## Verify

1. Launch the profile with `ccr "<profile-name>"`.
2. Send one message in DSH (Web UI or `headless`).
3. Open **Request logs** in CCR and confirm the request arrived on the gateway with the DeepSeek Harness client tag.

## Common issues

- **`dsh` not found:** install `@deepseek-ai/dsh` or set `CCR_DEEPSEEK_BIN` / `DSH_BIN` in the profile environment.
- **Model missing or rejected:** confirm the selected model exists in an enabled CCR provider and re-save the profile.
- **Direct `dsh` sessions bypass CCR:** this is expected; DeepSeek Harness profiles are isolated to CCR launches and do not modify the system default `~/.dsh` configuration.
- **Config compatibility:** DeepSeek Harness is in developer preview and may change its patch format in newer releases. Update CCR and regenerate the profile if DSH reports a config error.
