---
title: Claude Code setup and configuration
pageTitle: Claude Code
eyebrow: Detailed configuration
lead: "Connect Claude Code (CLI and App) to miwu so every request runs through your providers, routing, and Fusion models."
---

## Who this is for

Claude Code is Anthropic's coding agent. miwu supports both of its surfaces:

- **Claude Code CLI** — the terminal agent.
- **Claude App** — the desktop app.

Use this page when you want to route Claude Code to a non-Anthropic provider, pin a specific model, run several separate Claude Code instances, or attach an IM bot.

> New to miwu? Add a provider and model first, then come back here. See [Add a provider](/en/guides/provider/) and the [Agent Config overview](/en/configuration/profiles/).

## Prerequisites

1. miwu Desktop is running and at least one provider + model is configured.
2. Claude Code is installed and logged in on this machine, or you will open it from miwu.
3. You are on the **Agent Config** page and click **Add profile**.

## Create the profile

1. In **Workspace → Configuration**, click the add button in the **Agents** column and choose **Claude Code**.
2. Enter a **Config name** (for example `Claude Code - Work`).
3. Choose **Effect scope** and **Entry mode**.
4. Select a **Model** (or leave it empty to keep the Claude Code default).
5. Optionally fill in model aliases and advanced settings.
6. If the entry mode includes App and you use AgentClaw, bind a **Bot**.
7. **Save**, then open Claude Code from miwu (terminal button for CLI, play button for App).

## Configuration reference

| Field | How to set it | Effect |
| --- | --- | --- |
| Agent | Choose **Claude Code** | Creates Claude Code launch entries in miwu. |
| Config name | Free text, e.g. `Claude Code - Work` | Identifies the profile in miwu. Desktop commands use `miwu-app "<name>"`; CLI commands use `miwu "<name>"`. |
| Enabled | Toggle on/off | Disabled profiles are not applied and are not offered as launch entries. |
| Effect scope | `Only opened from miwu` / `System default` | Keeps changes limited to miwu launches, or makes this the system-default Claude Code profile. Only one enabled system-default Claude Code profile is allowed. |
| Entry mode | `CLI & APP` / `CLI only` / `App only` | `CLI & APP` exposes both the terminal command and the App button; `CLI only` only generates a CLI command; `App only` only exposes the App. |
| Model | A provider model or Fusion model, e.g. `Moonshot/kimi-k3` | Default model for this profile. Leave it empty to keep Claude Code's own default model. |
| Fable model | Optional model selector | Overrides the model Claude Code uses for the Fable tier. |
| Opus model | Optional model selector | Overrides the Opus tier. |
| Sonnet model | Optional model selector | Overrides the Sonnet tier. |
| Haiku model | Optional model selector | Overrides the small/fast tier. |
| Settings file | Path | Used for the system-default Claude Code profile. |
| Environment variables | Key/value rows | Optional advanced overrides; leave empty for normal use. |
| Bot | Select a saved Bot (App entry only) | Binds an AgentClaw IM bot to the Claude App entry. CLI does not forward bot messages. |

### Settings, environment variables, and subagents

Open **Advanced → Edit Claude settings** in the profile. Search by key or description, or filter for configured entries. **Save** applies the changes across tabs. **Cancel** discards the current edits.

- **Settings** edits `claudeSettings`. Selecting `permissions.defaultMode`, for example, creates a nested object. Clearing a switch restores inheritance. Selecting `false` explicitly turns it off. Personal preferences in `~/.claude.json` stay unchanged. See the [Claude Code settings reference](https://code.claude.com/docs/en/settings-reference).
- **Environment variables** edits `env` and stores values as strings. The catalog identifies entries controlled by administrators, the running client, or the gateway. Add custom variables in the key/value list under Advanced. See the [environment variable reference](https://code.claude.com/docs/en/env-vars).
- **Subagents** edits `claudeAgents` for Claude Code CLI sessions launched through miwu. Enter a JSON object keyed by name, with a `description` and `prompt` for each subagent. miwu passes the definitions via `--agents`. An explicit `--agents` argument takes precedence. Keep secrets out of definitions because process arguments can be visible to others. See [Claude Code subagents](https://code.claude.com/docs/en/sub-agents).

The following example shows part of a profile. In the Subagents tab, paste only the value of `claudeAgents`.

```json
{
  "claudeSettings": { "permissions": { "defaultMode": "plan" } },
  "env": { "CLAUDE_CODE_SUBAGENT_EFFORT": "high" },
  "claudeAgents": {
    "reviewer": {
      "description": "Review code changes",
      "prompt": "Read the changes and report possible regressions with file paths.",
      "tools": ["Read", "Grep"],
      "model": "inherit"
    }
  }
}
```

### Model aliases

Claude Code picks a model per tier. The **Model** field sets the default. The optional **Fable / Opus / Sonnet / Haiku model** fields override each tier individually, so you can, for example, run a strong provider model for Opus while keeping a cheaper one for Haiku. Leave a tier empty to let Claude Code choose it.

### CLI vs App model lists

| Entry | Model list source | Notes |
| --- | --- | --- |
| Claude Code CLI | miwu gateway model discovery | Use `/model` in the CLI to see and switch models exposed by miwu, including Fusion models. |
| Claude App | miwu model list | Open Claude App from miwu to use the model list for this profile. |

## Open and use

- **CLI:** click the terminal button on the desktop profile card and run the copied command:
  ```text
  miwu-app "Claude Code - Work"
  ```
  For CLI, run:
  ```text
  miwu "Claude Code - Work"
  ```
  Inside Claude Code, run `/model` to view and switch the models miwu exposes.
- **App:** click the play button. miwu opens Claude App with this profile. Reopening the same profile activates the existing window.

## Multi-instance

Create separate Claude Code profiles when you want different models, scopes, or bots.

## AgentClaw (Bot)

If you bind a Bot and open Claude App from miwu, Claude App can relay conversations through the selected IM channel. See [AgentClaw](/en/agentclaw/) for the full IM setup.

## Verify

1. Open Claude Code from miwu.
2. Send one message and confirm it replies.
3. Open **Workspace → Diagnostics → Requests** in miwu and confirm the request passed through the miwu gateway (and which provider/model it used).
4. In the CLI, run `/model` and confirm the miwu-exposed models appear.

## Common issues

- **Requests do not reach miwu:** confirm the profile is **Enabled** and you opened Claude Code from miwu (not from the system). A directly-opened Claude Code is not affected unless the scope is **System default**.
- **`/model` shows no miwu models:** confirm a provider + model is configured.
- **Claude App did not pick up the config:** Claude App is already running — reopen it from miwu, or restart it when prompted.
- **Model aliases have no effect:** aliases only change which provider model a Claude Code tier uses; the value must be a valid `Provider/model` or Fusion model that miwu can serve.

## Gateway model metadata and safeguards

Model discovery exposes `context_window`, `max_context_window`, and `max_input_tokens` at the model's top level when a context limit is known. Set an explicit model context limit for local models. Whether a particular Claude Code version uses that metadata to trigger automatic compaction depends on the client; exposing it does not itself change the client's compaction policy.

For native Anthropic Messages providers, miwu preserves the `safeguards` request field together with its `anthropic-beta` header, `safeguard_results` in JSON and SSE, and tool-use IDs. Server classifier availability and billing eligibility depend on the upstream provider and account. See Anthropic's [gateway protocol](https://code.claude.com/docs/en/llm-gateway-protocol) and [auto-mode classifier billing](https://code.claude.com/docs/en/auto-mode-classifier-billing). miwu does not manufacture eligibility or classifier verdicts.

When miwu converts a Messages request to a protocol that lacks `safeguards`, it omits the field and forwards the request. The requested review will not run, even if the request returns HTTP 200. Choose a native Anthropic Messages route if you require server-side review.

Native Anthropic virtual models preserve opaque request fields and server verdicts in JSON, buffered SSE and optimistic SSE, with the original tool-use IDs. A virtual model that runs internal gateway tools rejects `safeguards` requests before any upstream call or tool execution. miwu forwards upstream verdicts and does not generate verdicts for providers without this protocol. No-charge eligibility still depends on the upstream platform and account rollout.
