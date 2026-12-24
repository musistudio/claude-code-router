---
title: Add a provider
pageTitle: Add a provider
eyebrow: Quick start
lead: "Connect to a running CCR instance in the panel above, or use the desktop steps below to enter credentials, choose models, and verify protocols for each model."
---

## Add the provider

1. Open **Providers** and click **Add Provider**.
2. Choose a built-in preset under **Select preset provider**. Presets fill common API endpoints, protocols, and icons automatically.
3. If the service is not listed, choose **Other / custom API endpoint** and enter a **Name** and **API endpoint**.
4. In the **Add credentials** step, enter the **API key**.
5. Select models from the list or enter model IDs manually. CCR only fetches the model list at this stage.
6. **Auto detect protocols** is on by default. Click **Detect protocols** to send short inference requests to each selected model using the candidate protocols. This can send several requests per model and may incur charges or count against rate limits.

Preset providers hide the API endpoint field by default. Override it in **Advanced settings** if needed.

## Protocols

The protocol decides which request format CCR uses to talk to the upstream. It is chosen by auto-detection by default; use the table below when you need to pick manually.

| Protocol | Best for |
| --- | --- |
| OpenAI Chat | Most OpenAI-compatible services |
| OpenAI Responses | Services that support the Responses API |
| Anthropic Messages | Anthropic official or Anthropic-compatible services |
| Gemini Generate | Gemini official or Gemini-compatible services |
| Gemini Interactions | Services that support the Gemini Interactions protocol |

## Review results and save

Expand a model to see its results. In automatic mode, each selected model needs at least one verified protocol before saving. CCR saves the working protocols and endpoints for each model. If a model fails, retry, remove it, or turn off automatic detection in **Advanced settings** and select protocols manually.

In manual mode, **Check Connection** can test a subset of models. These requests may also incur charges.

## Multiple keys and usage

For teams or high-frequency usage, switch to the **Credential pool** tab in the credentials step, add multiple upstream keys, and configure priority, weight, and limits. CCR rotates between them according to your rules.

To show balance or remaining quota in the provider list, tray, or overview, turn on **Fetch usage** in the form, choose a usage mode, and test the field mapping.

For full details on credential limits and usage field mapping, see [Provider config](../../configuration/providers/).

## Related pages

- [Install and start CCR](../install/)
- [Connect Agent Config](../agent-profile/)
- [Provider config](../../configuration/providers/)
- [Routing](../../configuration/routing/)
