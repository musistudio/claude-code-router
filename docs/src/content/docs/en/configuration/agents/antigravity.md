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

These commands assume a profile named `Antigravity`. For miwu Desktop, use `miwu-app` in place of `miwu`.

```sh
miwu Antigravity app
miwu Antigravity cli
miwu Antigravity cli -- models
miwu Antigravity cli -- --model provider/model -p "Hello"
```

## Web and image search

Enable **Web search** under **Advanced → MCP tools → Built-in tools**, select a search provider, and reopen the profile. With a function-calling model, `search_web` can return web snippets and sources. Try “Find images of Mount Fuji and cite their sources” with Brave, Tavily or Bing in the desktop browser.

Select an image model on the same page and reopen the profile to use `generate_image` and `edit_image` through `miwu-tools`. Enabling **Read web pages** adds `read_url_content`. Remote servers with **Server tool** enabled under **MCP servers** appear as `server__tool`. See [MCP tools](../../toolhub/).

## Troubleshooting

- Quit any running instance before switching app profiles. On macOS, the advanced `APP_PATH` field accepts `/Applications/Antigravity.app` or its executable. You can stop a miwu-launched instance from its profile card.
- miwu searches `PATH` and `~/.local/bin` for `agy`. Set `MIWU_AGY_BIN` in the profile environment to override the executable. miwu passes `--no-server` to keep the CLI from reusing another profile's key. Omit `--server`.
- miwu sets `AGY_LLM_GATEWAY_*` variables for the local endpoint, profile key and models, using OpenAI Chat Completions. Bind the miwu gateway to `127.0.0.1`. Administrator settings can take precedence over these variables.
- **Open from miwu** uses a private home and app data directory. You may need to sign in again.
- **Modify global settings** writes the gateway, profile key and models to `~/.gemini/config/config.json` for both the current app and CLI. Restart existing instances. When disabled, miwu restores the gateway and models if they still match its settings and preserves new plugin settings.
