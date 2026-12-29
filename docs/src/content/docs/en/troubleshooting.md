---
title: miwu Q&A
pageTitle: Q&A
eyebrow: Q&A
lead: "Symptom-first troubleshooting for miwu: agents bypassing the gateway, empty diagnostics, 401/403 or model-not-found errors, unexpected routing, recipes/undo, miwu Cloud sync and device network, and optional build features."
---

## Q&A

### Setup and diagnostics

#### Q: My agent is bypassing miwu. Where should I check first?

A: Traffic bypasses miwu if the gateway is stopped, the agent was launched outside miwu, or the profile scope does not match. Check in order:

1. Hover over the icon to the left of the address in the title bar. If the status is **Stopped**, click the play icon to start the gateway and check that the status changes to **Running**.
2. Confirm you launched the agent from its **Workspace → Configuration** card (or `miwu-app` / `miwu`), unless you explicitly enabled a **Global** profile for that agent.
3. Click the agent to open **Agent Inspector** and verify the profile is enabled with a valid model bound.

#### Q: Diagnostics shows no request logs or session traces. Why?

A: New configurations keep request logs and session analysis **off by default**, with body capture set to **Metadata only**.

1. Click the enable button on **Workspace → Diagnostics**, or turn on **Request logs** under **Settings → Logs** (which enables both request logs and session analysis).
2. To inspect request/response bodies temporarily, switch **Request and response bodies** to **Errors only** or **All requests**.
3. Logging applies only to new requests after enabling; retention is configurable under **Settings → Logs → Log retention** (default 1 day).

#### Q: I don't see Bots, Built-in browser automation, or Claude Design. Why?

A: The default build ships the compact core without `agentclaw`, `browser-tools`, or `product-apps`. Build with `npm run build:full` or set `MIWU_FEATURES=all` when packaging to include them.

### Connection and authentication errors

#### Q: A provider returns 401 or 403. How do I fix it?

A: This indicates an upstream credential or protocol issue. Open **Workspace → Configuration → Provider Inspector** and check:

1. Whether the API key (or pool entry) under **Connection** is valid and enabled;
2. Whether the endpoint URL and default protocol (or per-model override in **Model Inspector**) match the provider;
3. Whether custom headers are required under **Advanced**.

Verify afterward with the connectivity check in **Connection** or **Model Inspector**.

#### Q: How do I troubleshoot `model not found`?

A: The resolved model ID does not exist on the upstream provider. Compare **Provider Inspector → Models**, the model bound in **Agent Inspector**, and target models in **Configuration → Global rules**, or inspect `resolved provider` and `resolved model` in **Diagnostics → Requests**.

#### Q: One key in a credential pool keeps failing. What should I do?

A: miwu automatically cools down credentials returning `401`, `403`, `429`, or `5xx` for 60 seconds and fails over to remaining healthy keys. Filter **Diagnostics → Requests** by credential to identify the failing key and check its quota or permissions in your provider dashboard.

#### Q: How do I diagnose request timeouts?

A: Expand the failed row in **Diagnostics → Requests** to review **streaming experience metrics** and error details—distinguishing upstream latency, proxy issues, and MCP timeouts. Check **Settings → General → Proxy** (`none` / `system` / `custom`) for network issues, or edit the server under **Advanced → MCP tools** and raise its timeouts in **Advanced settings**.

### Routing, Recipes, and rollback

#### Q: Requests hit the wrong model. How do I trace why?

A: Click **Workspace → Configuration → Route preview** (or run `miwu routing explain`) with a sample JSON request to inspect static rule matching locally, then cross-check `request model`, `resolved provider`, `resolved model`, and the route trace in **Diagnostics → Requests**. Remember that **Profile routing** runs before **Global rules**, and rules match first-hit top-to-bottom.

#### Q: How do I undo a routing change or an applied Recipe?

A: Use the matching rollback path:

- For a route or canvas edit, click **Undo last edit** in the same **Workspace → Configuration** window before reloading.
- For an applied recipe, click **Undo last apply** in **Configuration → Recipes**, or run `miwu config rollback --token <capabilities.undo>`.

Both actions preserve your latest overview and tray layouts, theme and gateway keys. Other configuration changes invalidate the previous undo.

### miwu Cloud and Device Network

#### Q: What if I lost my miwu Cloud sync key?

A: The sync key (`miwue_...`) encrypts data locally with AES-256-GCM, is never uploaded, and cannot be recovered by resetting your account password. Confirm a trusted local configuration exists, sign in again within 5 minutes, generate a new key with `miwu cloud keygen` (or Desktop's reset flow), and run `miwu cloud reset-sync --confirm` to replace the encrypted cloud snapshot.

#### Q: Why does Personal Device Network reject a model or fail requests?

A: Personal Device Network exposes `/v1/chat/completions` only and requires direct RestAI HTTPS or loopback HTTP providers—it does not support re-sharing `miwu-cloud`, wildcard `*` models, account plugins, custom headers, custom bodies, or request transformers. Offline devices fail cleanly and never fall back to paid Cloud models.

### Fusion and AgentClaw

#### Q: Fusion isn't calling its attached tools. What should I check?

A: Check in order:

1. Whether the Fusion model is actually bound to the active route in the **Configuration** canvas (**Tools** column or **Model Inspector → Attach tools**);
2. Whether the vision model, search API key, media model, or custom MCP server is configured and discovers tools cleanly;
3. Whether tool timeouts are too short.

#### Q: An AgentClaw Bot isn't receiving messages. How do I debug it?

A: First verify your build includes the `agentclaw` feature flag. Then check the bot toggle and credentials under **Settings → Bots**, the bot binding and forward/handoff switches in the target **Agent Inspector**, and confirm the corresponding Agent App stays open through miwu.
