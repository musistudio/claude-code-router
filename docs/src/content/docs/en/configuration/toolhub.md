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
| On demand | `deferred` | Uses the selected Tool Search mode when **On-demand discovery** is on. Otherwise only Fusion can use the server. |
| Fusion only | `fusion` | Leaves this server out of agent MCP configurations. |

Discovery defaults to off. New servers in MCP tools, JSON imports and `miwu mcp add` default to direct access when discovery is off and on-demand access when it is on. Servers created in Fusion default to Fusion only. Save and reopen your agent from miwu. Only add trusted servers. Direct connections let agents start local commands.

## Tool Search mode

In **Advanced → MCP tools**, enable **On-demand discovery**, mark occasional servers **On demand**, save and reopen the agent from miwu. Start with **Automatic**. Third-party models need ordinary function calling.

| Mode | `toolHub.searchMode` | Behavior |
| --- | --- | --- |
| Automatic | `auto` | Keeps native search for matching protocols with deferred tool support. Translates across protocols or for incompatible models. Legacy servers with no access mode keep the MCP proxy. |
| Client native | `native` | Registers servers by name and delegates discovery to the client. |
| Gateway compatibility | `gateway` | Translates search to ordinary function calls even when the provider advertises support. |
| MCP proxy | `mcp` | Exposes `tool_hub.resolve` and `tool_hub.invoke` through `miwu-toolhub` for agents without client search. |

If a provider rejects `defer_loading` or `tool_search` on a compatible endpoint, set `supportsDeferredTools` to `false` on the provider or model, or select **Gateway compatibility**. Automatic mode uses protocol and configuration information without probing the upstream.

The gateway loads tools referenced by Claude Code or returned by Codex into subsequent requests. The client retains original tool names, namespaces, execution and approval prompts. Named servers may connect at client startup. Deferral controls when the model receives tool definitions.

When an HTTP client sends a deferred catalog without its own search tool, the gateway offers local BM25 search. Each request permits up to four searches, each of which may add another model request. The gateway can only discover tools the client supplies. WebSocket requests and requests with `safeguards` send definitions upfront when the client has no search tool.

Gateway and MCP proxy searches return up to 10 matches by default, configurable from 1 to 20. Clients set their own search limits. Only the MCP proxy uses the optional fallback model. For weak, ambiguous or missing matches, it sends the task, supplied context and candidate names and descriptions to that model. Leave the model empty for local search only.

## Server tools

In **Advanced → MCP tools → Server tools**, set **Web search fallback** to **Prefer native search**. Choose a search provider, save, and reopen your agent. This setting defaults to off and works independently of **On-demand discovery**. The model needs ordinary function calling.

Supported declarations include Claude Messages `web_search`, Codex Responses `web_search` and `web_search_preview`, Chat Completions `web_search_options` and Gemini `generateContent` with `googleSearch` or `google_search`. Client tools retain their existing permission checks.

- On desktop, **In-app Browser** works without an extra search API key. For the CLI or web gateway, choose Brave, Bing, Google CSE, Serper, SerpAPI, Serply, Tavily or Exa. Empty credentials default to gateway environment variables.
- Enable **Codex live search** to set `web_search = "live"` in managed Codex profiles with no existing preference. Explicit `"disabled"` and `"cached"` preferences remain in place. Cache-only requests can use matching results from the past 15 minutes for the same gateway API key. A miss reports failure without a live lookup.
- **Antigravity** runs `search_web` with its existing permission checks. For authenticated profiles, ToolHub handles the dedicated search subrequest. The selected service receives the query and optional `site:` filter, and returns snippets and sources. In OpenAI mode the model can request images with a query such as `images: Mount Fuji`.
- **Image search** works with Brave, Tavily and Bing in the desktop browser. Codex advertises image support through `search_content_types`. Responses clients can request structured results by including `web_search_call.results` in `include`. Gemini supports `searchTypes.imageSearch` and Antigravity’s `enhancedContent.imageSearch`. Results contain image links and any available sources, thumbnails and descriptions. ToolHub leaves original images on their host. A mixed request may run two searches.
- **Read web pages** enables hosted Claude `web_fetch` and Codex `open_page` and `find_in_page`. Find returns up to ten excerpts using case-insensitive literal matching. Reads reuse page text within a request. Cache-only searches disable page reads.
- **Built-in reader** works with any search provider. The gateway connects directly to public HTTP(S) URLs from user messages or this request’s search results. It checks domains, DNS answers and redirects, sends no cookies and runs no page scripts. Static HTML, plain text and Markdown are limited to 2 MiB and 256,000 extracted characters. With Tavily search, choosing **Tavily Extract** sends URLs to Tavily. Existing Tavily page reading settings keep this behavior.
- **Always use ToolHub** forces translation of supported declarations. Automatic mode checks the routed protocol, the model’s `capabilities.webSearch` setting and known first-party endpoints. Explicit Fusion search configurations retain priority.

Search and third-party extraction may incur fees. The gateway allows up to four calls per tool and six total per request, subject to lower requested limits. Tool calls may add model requests. The gateway buffers Responses and Gemini tool turns before forwarding them, which can delay the first token.

Example for the desktop gateway

```json
{
  "toolHub": {
    "serverTools": {
      "mode": "auto",
      "webSearch": { "provider": "browser", "resultCount": 5, "timeoutMs": 30000 },
      "webFetch": true,
      "pageReader": "builtin",
      "codexLive": true
    }
  }
}
```

### Image generation and editing

Select a configured Images API model under **Server tools → Image generation and editing**. Save and reopen your agent. Selecting a model enables the media service. Image tools and remote MCP are off by default. Both work independently of web search and on-demand discovery.

- **Claude Code, Codex and Antigravity** can call `generate_image` and `edit_image` through the local `miwu-tools` MCP server. The tools return a local path. Editing accepts one to three images in directories permitted by the media service. Keep the agent’s tool approval prompts enabled.
- **Codex** native image requests use the profile’s enabled image model first, then the shared model. A dedicated model suppresses the duplicate MCP image tools.
- **Responses API** clients can declare `{"type":"image_generation","action":"auto"}` or choose `generate` or `edit`. Each turn can return one Base64 image in `image_generation_call.result`. Edits accept inline PNG, JPEG or WebP. When converting protocols, you can also reference a stored result with the same gateway key. Local history has size and time limits. Resend large images inline. Masks, transparent backgrounds and partial previews are unsupported.

The image provider receives prompts and edit images. Calls may incur charges.

### Remote MCP

Register a trusted Streamable HTTP or SSE server under **MCP tools**, then grant access under **Remote MCP access**. Gateway clients can invoke selected servers with their configured credentials. Each declaration must match the registered name and URL. Only enable services you intend to share with gateway clients. Stdio servers, custom request headers and hosted connector IDs are unsupported here.

- **Claude Messages** accepts `mcp_servers` and a matching `mcp_toolset`. Use `default_config` and `configs` to enable and defer tools. Calls and results appear as `mcp_tool_use` and `mcp_tool_result`.
- **Responses** accepts `type: "mcp"`, `server_label`, `server_url` and optional `allowed_tools`. By default, the client receives an `mcp_approval_request` before execution. Resend the same server declaration and credentials with an `mcp_approval_response` containing `approval_request_id` and a boolean `approve`. Each approval is bound to the gateway key, server and original arguments, expires after ten minutes and can be used once. Only relax `require_approval` for trusted tools.
- **Antigravity** lists authorized tools under `miwu-tools` as `server__tool` and manages approvals locally. The server-side adapters support text and structured results.

Merge these settings into your configuration after registering the image model `paint/gpt-image-1` and remote server `lab`.

```json
{
  "mediaTools": { "enabled": true },
  "toolHub": {
    "serverTools": {
      "imageModel": "paint/gpt-image-1",
      "remoteMcpServers": ["lab"]
    }
  }
}
```

## Existing configurations

miwu merges `agent.mcpServers` with legacy `toolHub.mcpServers`, giving the former precedence for case-insensitive name collisions. Editing the list through MCP tools or the CLI consolidates both under `agent.mcpServers`. Servers with no `mode` follow `toolHub.enabled` as before. They use discovery when enabled and remain available only to Fusion otherwise. The `settings.toolhub` shortcut still works.

## Built-in browser automation

> **Build feature flag note**: **Built-in browser automation** and **Chrome login import** are gated behind the optional `browser-tools` build flag and are **omitted in the default compact build**. Use a full build (`npm run build:full`, `MIWU_FEATURES=browser-tools`, or `MIWU_FEATURES=all`) to enable them.

Turn on **Built-in browser automation** in **Advanced → MCP tools**, save, and reopen Claude Code or Codex from miwu. Agents connect directly to `miwu-browser-automation` with the profile's gateway credentials. This works without discovery or a resolver model. The switch retains the existing `toolHub.browserAutomation` setting. Turning off discovery leaves browser access unchanged.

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
    "searchMode": "auto",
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

- Only proxied servers require `miwu-toolhub`. Check for the original server name when using client discovery.
- If a tool is missing, check that the server can list tools. Try an exact name or choose a model for cross-language searches.
- If Chrome login import stalls, load `extension/chrome` and grant access to the target domains.
- miwu preserves an existing Codex server with the same name. Choose a different name to avoid a conflict.
