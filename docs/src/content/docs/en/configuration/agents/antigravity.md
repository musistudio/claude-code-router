---
title: Antigravity setup and configuration
pageTitle: Antigravity
eyebrow: Configuration
lead: "Use one CCR profile for the Antigravity desktop app and the agy command line."
---

## Create a profile

1. Install a version of Antigravity App or CLI that supports [Google gateway mode](https://docs.cloud.google.com/gemini/enterprise/docs/ai-developer-tools/connect-enterprise-gateway) with OpenAI Chat Completions. Configure at least one model in CCR.
2. Open **Agent Profiles**. For your first profile, click the **Antigravity** icon under **Connect agent**. If you already have profiles, click **Add profile** and choose **Antigravity** from the **Agent** menu. Both CLI and App are enabled by default. You can also choose either one.
3. Choose a default model. To limit the choices, set the **Allowed model list** under **Advanced settings**. CCR puts the default first and uses it for all three background model tiers.
4. Save the profile. Start the app or copy the CLI command from the profile card. Send a message, then check the provider and model in **Request logs**.

## Launch from a terminal

These commands assume a profile named `Antigravity`. For CCR Desktop, use `ccr-app` in place of `ccr`.

```sh
ccr Antigravity app
ccr Antigravity cli
ccr Antigravity cli -- models
ccr Antigravity cli -- --model provider/model -p "Hello"
```

## Troubleshooting

- Quit any running instance before switching app profiles. On macOS, the advanced `APP_PATH` field accepts `/Applications/Antigravity.app` or its executable. You can stop a CCR-launched instance from its profile card.
- CCR searches `PATH` and `~/.local/bin` for `agy`. Set `CCR_AGY_BIN` in the profile environment to override the executable. CCR passes `--no-server` to keep the CLI from reusing another profile's key. Omit `--server`.
- CCR sets `AGY_LLM_GATEWAY_*` variables for the local endpoint, profile key and models, using OpenAI Chat Completions. Bind the CCR gateway to `127.0.0.1`. Administrator settings can take precedence over these variables.
- Only processes started by CCR receive these settings. CCR leaves `~/.gemini/config/config.json` unchanged. Launching from the Dock or running `agy` directly keeps your existing configuration.
