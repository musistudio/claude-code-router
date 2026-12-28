---
title: Antigravity setup and configuration
pageTitle: Antigravity
eyebrow: Detailed configuration
lead: "Use one miwu profile for the Antigravity desktop app and the agy command line."
---

## Create a profile

1. Install a version of Antigravity App or CLI that supports [Google gateway mode](https://docs.cloud.google.com/gemini/enterprise/docs/ai-developer-tools/connect-enterprise-gateway) with OpenAI Chat Completions. Configure at least one model in miwu.
2. Open **Workspace → Configuration**, click the add button in the **Agents** column, and choose **Antigravity**. Both CLI and App are enabled by default, or you can pick either one.
3. Choose a default model. To limit choices, set **Allowed model list** in the right-hand **Agent Inspector**. miwu puts the default first and maps all three background model tiers to it.
4. Save the profile, launch the app or copy the CLI command from the card, send a message, and check the resolved provider and model in **Diagnostics → Requests**.

## Launch from a terminal

These commands assume a profile named `Antigravity`. For miwu Desktop, use `ccr-app` in place of `ccr`.

```sh
miwu Antigravity app
miwu Antigravity cli
miwu Antigravity cli -- models
miwu Antigravity cli -- --model provider/model -p "Hello"
```

## Troubleshooting

- Quit any running instance before switching app profiles. On macOS, the advanced `APP_PATH` field accepts `/Applications/Antigravity.app` or its executable. You can stop a miwu-launched instance from its profile card.
- miwu searches `PATH` and `~/.local/bin` for `agy`. Set `CCR_AGY_BIN` in the profile environment to override the executable. miwu passes `--no-server` to keep the CLI from reusing another profile's key. Omit `--server`.
- miwu sets `AGY_LLM_GATEWAY_*` variables for the local endpoint, profile key and models, using OpenAI Chat Completions. Bind the miwu gateway to `127.0.0.1`. Administrator settings can take precedence over these variables.
- Only processes started by miwu receive these settings. miwu leaves `~/.gemini/config/config.json` unchanged. Launching from the Dock or running `agy` directly keeps your existing configuration.
