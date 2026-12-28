---
title: Add a provider
pageTitle: Add a provider
eyebrow: Quick start
lead: Connect upstream model services in Configuration using smart paste, automatic local discovery, built-in presets, or custom endpoints, with optional credential pools and usage tracking.
---

## Add the provider

Open **Workspace → Configuration** and click the add button in the **Providers** column (or press `⌘K` / `Ctrl+K` → Add provider) to open the quick-connect sheet. You can connect in three ways:

### Option 1: Smart paste (recommended)

Paste any of the following into the top omnibox to generate a pre-filled provider draft:

- **API key**: Matches official provider key patterns and fills in the preset endpoint.
- **cURL command**: Extracts URL, `Authorization` / `x-api-key` / `x-goog-api-key` / `?key=`, custom headers, model ID, and extra body fields.
- **JSON or `.env` snippet**: Detects common fields such as `api_base_url`, `baseUrl`, `api_key`, and `models`.
- **Endpoint URL**: Infers protocol from path suffixes (`/chat/completions`, `/responses`, `/messages`, `:generateContent`).
- **Shareable link**: Accepts secret-free `miwu://recipe?payload=...` provider links.

> Always review the parsed endpoint and protocol before fetching models or running a live test. Re-check keys and custom headers when switching presets.

### Option 2: Automatic local discovery

The quick-connect sheet scans local sources for one-click import:

- **Local agent logins**: Existing authenticated setups for Claude Code, Codex, Grok CLI, Kimi CLI, OpenCode / OpenCode Go, and ZCode.
- **Local inference servers**: Ollama (`127.0.0.1:11434`), LM Studio (`127.0.0.1:1234`), vLLM (`8000`), llama.cpp (`8080`), MLX (`8081`), and SGLang (`30000`).
- **Environment & tool credentials** (Desktop and CLI): Known API keys in shell RC files, `.env`, Continue, and Aider.

> In Web UI mode, service discovery runs on the **gateway host**.

### Option 3: Preset gallery or custom endpoint

1. Pick from 30+ categorized presets (`All`, `Global`, `China`, `Aggregator`) such as OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, Moonshot, Kimi Coding, Zhipu / Z.AI, MiniMax, Mistral, Bailian, SiliconFlow, and Xiaomi MiMo, or choose a custom endpoint.
2. Fill in **Name**, **API endpoint**, and **API key** (OpenRouter also supports one-click PKCE OAuth).
3. Fetch the remote model list or bulk-enter model IDs, then enable the models you want to use.

## Quick connect from the CLI

You can also discover and add providers directly from the terminal:

```sh
# Scan local inference servers (pass --import to save)
miwu scan

# Scan environment variables and external tool configs (masked output; pass --import to save)
miwu scan --credentials

# Pass an API key safely over stdin and bind to an agent
printf '%s' "$MODEL_API_KEY" | miwu add \
  --url https://relay.example.org/v1 \
  --name Work \
  --model gpt-5.2 \
  --protocol openai_responses \
  --for codex \
  --stdin

# Import directly from a cURL command
miwu import-curl 'curl https://api.openai.com/v1/chat/completions -H "Authorization: Bearer sk-..." -d "{\"model\":\"gpt-4o\"}"'
```

## Protocols

The protocol controls the wire format miwu uses when talking to the upstream provider:

| Protocol | Config identifier | Typical use |
| --- | --- | --- |
| OpenAI Chat | `openai_chat_completions` | Most OpenAI-compatible and local servers |
| OpenAI Responses | `openai_responses` | Services supporting the Responses API (including `WS /v1/responses`) |
| Anthropic Messages | `anthropic_messages` | Official Anthropic and Anthropic-compatible APIs |
| Gemini Generate | `gemini_generate_content` | Official Gemini and GenerateContent-compatible APIs |
| Gemini Interactions | `gemini_interactions` | Services supporting the Gemini Interactions API |

Set provider defaults in **Provider Inspector → Advanced**, or override protocol and compatibility flags (`defer_loading`, thinking parameter forwarding) per model in **Model Inspector**.

## Verify connectivity and save

1. After saving, click **Test connection** in **Provider Inspector → Connection**, or **Test this model** inside a specific **Model Inspector**.
2. Live connectivity checks send a short inference request upstream and may incur small charges or count toward rate limits.
3. When request logs detect model protocol or parameter errors, the routing canvas highlights the affected model with a diagnostic badge and quick-fix hints inside **Model Inspector**.

## Credential pools and usage tracking

- **API Key Pool**: In **Provider Inspector → Connection**, switch to a credential pool to add multiple keys with priority, weight, and per-key rate limits (`rpm`, `tpm`, etc.). Keys returning `401`, `403`, `429`, or `5xx` enter a 60-second cooldown while miwu fails over to remaining keys.
- **Usage & balance tracking**: In **Provider Inspector → Usage**, enable **Fetch usage** and select **Standard usage endpoint**, **HTTP JSON request** (with live response testing and clickable JSONPath mapping), **Browser request** (reusing miwu Desktop's built-in browser session), or **Raw connector JSON**. Balances then appear in **Overview** and the **Tray**.

See [Providers & configuration](../../configuration/providers/) for full field details, model metadata, and safe disable/delete replacement.

## Related pages

- [Install and start miwu](../install/)
- [Connect Agent Config](../agent-profile/)
- [Providers & configuration](../../configuration/providers/)
- [Routing](../../routing/)
- [One-click import](../../provider-import/)
