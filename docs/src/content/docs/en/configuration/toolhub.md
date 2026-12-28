---
title: MCP tools
pageTitle: MCP tools
eyebrow: MCP tools
lead: Manage one set of MCP servers for Claude Code, Codex and Fusion. Connect frequent tools directly and search for occasional tools on demand.
---

## Choose how agents connect

Open **Advanced → MCP tools** and add a server or import JSON. Every server is available for explicit binding in Fusion. **Agent access** determines what managed Claude Code and Codex instances see.

| Access | Config value | Agent behavior |
| --- | --- | --- |
| Direct | `direct` | Lists the server's tools independently of discovery. |
| On demand | `deferred` | Uses `ccr-toolhub` when **On-demand discovery** is on. Otherwise only Fusion can use the server. |
| Fusion only | `fusion` | Leaves this server out of agent MCP configurations. |

Discovery defaults to off. New servers in MCP tools, JSON imports and `ccr mcp add` default to direct access when discovery is off and on-demand access when it is on. Servers created in Fusion default to Fusion only. Save and reopen your agent from miwu. Only add trusted servers. Direct connections let agents start local commands.

## On-demand discovery

When discovery is on and at least one server uses it, the agent can search by task, tool or server with `tool_hub.resolve` and call a selected tool in the same session with `tool_hub.invoke`. The agent chooses the order of calls. The first lookup may connect to backends to populate the local catalog.

Leave the optional model empty to search locally. For weak, ambiguous or missing matches, a configured model receives the task, supplied context and candidate tool names and descriptions. Each search returns up to 10 tools by default, configurable from 1 to 20.

## Existing configurations

miwu merges `agent.mcpServers` with legacy `toolHub.mcpServers`, giving the former precedence for case-insensitive name collisions. Editing the list through MCP tools or the CLI consolidates both under `agent.mcpServers`. Servers with no `mode` follow `toolHub.enabled` as before. They use discovery when enabled and remain available only to Fusion otherwise. The `settings.toolhub` shortcut still works.

## Built-in browser automation

> **Build feature flag note**: **Built-in browser automation** and **Chrome login import** are gated behind the optional `browser-tools` build flag and are **omitted in the default compact build**. Use a full build (`npm run build:full`, `CCR_FEATURES=browser-tools`, or `CCR_FEATURES=all`) to enable them.

Turn on **Built-in browser automation** in **Advanced → MCP tools**, save, and reopen Claude Code or Codex from miwu. Agents connect directly to `ccr-browser-automation` with the profile's gateway credentials. This works without discovery or a resolver model. The switch retains the existing `toolHub.browserAutomation` setting. Turning off discovery leaves browser access unchanged.

Built-in browser automation is useful for tasks that need real browser state, such as opening sites, reading pages, filling forms, clicking buttons, scrolling, or completing web flows like ordering, booking, lookup, and checkout when no domain-specific capability exists. After it is enabled, the agent can:

- Open or attach built-in browser tabs, then navigate to URLs or search queries.
- Read page content and find buttons, links, form fields, and other page elements.
- Click, type, select, press keys, and scroll page elements.
- Wait for page loads, navigation, dialogs, or human handoff results before continuing.
- Request human help for login, verification codes, CAPTCHA, human checks, or manual confirmation.

When a web flow needs login, verification codes, CAPTCHA, a human check, or manual confirmation, miwu shows the built-in browser window and displays the requested action in the top toolbar. After the user clicks **Done** or **Hide**, the agent receives the result and continues. Handoff waits support up to 10 minutes.

### Chrome login import extension

Built-in browser automation can also import login state for selected domains from system Chrome into miwu's in-app browser. This lets the agent reuse sites where you are already signed in to Chrome. It requires the unpacked Chrome extension in this repository: `extension/chrome`.

Install it:

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select the repository's `extension/chrome` directory.

Import flow:

1. When a task needs existing Chrome login state, the agent can request an import; the user can also click the key button in miwu's in-app browser toolbar.
2. miwu creates a one-time import job and opens a confirmation page. Open the confirmation URL in Chrome with the extension installed.
3. If the confirmation page does not open in Chrome, copy the **Extension import URL** from the miwu dialog, open the miwu Login Import extension popup in Chrome, paste that URL, and click **Import Selected Domains**.
4. Review the requested domains on the confirmation page and click **Confirm and Import**, or confirm the import from the extension popup.
5. The Chrome extension reads cookies and localStorage for those domains and submits them to miwu. After it completes, the agent can continue the task in the built-in browser.

The extension reads only the domains listed in the miwu import job. It does not enumerate every Chrome cookie. For localStorage, the extension temporarily opens non-active tabs for the selected origins, reads `localStorage`, and closes those tabs. If the confirmation page says the extension does not have site access, allow the extension to access the target domains in Chrome extension settings, reload the unpacked extension, and try again.

> Note: Built-in browser automation depends on miwu Desktop's built-in browser and is only available in the desktop app. CLI, server deployments, and pure web environments do not include this built-in capability; use an external browser automation MCP server instead.

## Add MCP servers

### stdio

Use `stdio` for local command-line MCP servers. Configure:

- **Command**: launch command, such as `npx`, `node`, or `python`.
- **Arguments**: command arguments.
- **Working directory**: optional working directory.
- **Stdio message mode**: keep `newline-json` by default (the MCP stdio transport framing); use `content-length` only for LSP-style servers that expect header-prefixed messages.
- **Environment variables**: variables needed only by this MCP server.

### streamable-http / sse

Remote MCP servers need a URL. Authentication can use:

- **API key**: stored directly in the config.
- **API key env**: read from an environment variable.
- **Headers**: custom request headers.

If a remote server starts slowly or has long-running calls, adjust that server's **Startup timeout** or **Request timeout**.

The discovery timeout ranges from 8000 to 300000 ms and defaults to 60000 ms. Longer backend timeouts raise the effective limit. Import a single object, an array, `mcpServers` or `mcp_servers`.

### Parallel Search example

[Parallel Search MCP](https://docs.parallel.ai/integrations/mcp/search-mcp) provides public web search (`web_search`) and page extraction (`web_fetch`) without a Parallel account or API key. Free access is rate limited.

In **Advanced → MCP tools**, use **Import JSON** to add this remote server:

```json
{
  "mcpServers": [
    {
      "name": "parallel-search",
      "transport": "streamable-http",
      "url": "https://search.parallel.ai/mcp"
    }
  ]
}
```

Leave **API key**, **API key env** and **Headers** empty for anonymous access. Save and reopen the agent to search and read public pages. Queries, requested URLs and supplied context are sent to Parallel. Delete the server and reopen the agent to disconnect it.

## JSON example

```json
{
  "toolHub": {
    "enabled": true,
    "browserAutomation": false,
    "maxTools": 10,
    "requestTimeoutMs": 60000
  },
  "agent": {
    "mcpServers": [
      {
        "name": "filesystem",
        "mode": "direct",
        "transport": "stdio",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]
      },
      {
        "name": "parallel-search",
        "mode": "deferred",
        "transport": "streamable-http",
        "url": "https://search.parallel.ai/mcp"
      }
    ]
  }
}
```

The import dialog also accepts common MCP JSON:

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]
    }
  }
}
```

## Troubleshooting

- If `ccr-toolhub` is missing, check that discovery is enabled and at least one server uses it. Enabling the browser alone does not add this entry.
- If a tool is missing, check that the server can list tools. Try an exact name or choose a model for cross-language searches.
- If Chrome login import stalls, load `extension/chrome` and grant access to the target domains.
- miwu preserves an existing Codex server with the same name. Choose a different name to avoid a conflict.
