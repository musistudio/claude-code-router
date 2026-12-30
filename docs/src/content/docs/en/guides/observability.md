---
title: Enable logging and observability
pageTitle: Enable logging and observability
eyebrow: Quick start
lead: Verify your first miwu setup by enabling request logs and session analysis on demand in Diagnostics, sending a real prompt, and checking resolved routes, streaming metrics, and traces.
---

## Enable request logs and session analysis

To protect privacy and minimize disk writes, new configurations keep request logs and session analysis **off by default**, with body capture set to **Metadata only (`none`)**.

Enable them on demand from either place:

- **Quick enable**: Open **Workspace → Diagnostics** and click the enable button on the **Requests** or **Sessions** tab.
- **Fine-grained controls**: Open **Settings** (`⌘,` / `Ctrl+,`) → **Logs** to toggle **Request logs** (which powers both Requests and Sessions), adjust **Log retention**, and set **Request and response bodies** (`Metadata only`, `Errors only`, or `All requests`).

> After finishing body-level debugging, switch body capture back to **Metadata only** or turn off request logs. Changing the capture level does not purge previously stored records.

## Inspect request logs

Open **Diagnostics → Requests**, send a prompt from your agent, and refresh the list to inspect every request passing through the gateway:

- **Columns**: Time, Status, Stream indicator, Model (requested vs. resolved provider/model), Credential (shown automatically when a provider uses a credential pool), Tokens, and Duration.
- **Filtering & pagination**: Full-text search plus Status (`All` / `Success` / `Error`), Provider, Model, and Credential filters, with `10` / `25` / `50` / `100` rows per page.
- **Expanded details**: Click a row to inspect headers, **streaming experience metrics** (headers ready, first signal, first text, output speed, P95 gap, max stall), **route trace** (matched rules, hops, and rewrites), and—when body capture is enabled—interactive JSON tree and raw text inspectors.

Request log retention is configurable under **Settings → Logs → Log retention** (`1`, `3`, `7`, `14`, or `30` days; default `1` day). Billing and usage metrics persist separately in `usage.sqlite`.

### Diagnose a request

Select a request and open **Route trace → Route diagnostics**. Request logging with the default metadata-only policy is sufficient.

- **Agent profile** shows the name and ID associated with the authenticated key. A generic key does not identify a profile, even if the client supplies a profile name.
- **Matched route** shows the profile rule, global rule or default route selected at the time. Later edits leave recorded decisions intact.
- **Final target** identifies the last provider and model attempted. Check the status code to see whether the call succeeded.
- **Attempts** show the targets in order, along with status codes, delays and reasons for switching. A second call to the same model after a 429 indicates a retry after rate limiting. A switch to a different model after a 503 indicates fallback after an outage.

Older entries may lack some fields. Requests excluded by logging or sampling settings cannot be reconstructed later.

## Inspect session analysis

With **Request logs** enabled, switch to **Diagnostics → Sessions**:

1. Filter sessions by agent (all 11 supported agents plus unknown clients) and range (`24h`, `7d`, `30d`).
2. Search by title or ID. Diagnostics matches recent local Codex and Claude Code titles by session ID. It falls back to a logged title, the start of the first available user message, or the ID.
3. Open a session to inspect the following views.
   - **Call chain**: Waterfall view of LLM and tool runs with durations.
   - **Session Trajectory**: Searchable collapsible tree of conversation turns, tool calls, and subagent runs with a preview/raw detail pane.
   - **Session Records**: Chronological table of every request belonging to that session, linking directly to the full request detail modal.
   - **Token distribution** shows the input composition and ranks tools by result size for the latest successful main request. If none succeeded, it uses the latest successful request or the final attempt.

**Replies**, **Reasoning** and **Tool calls** are counted separately. Only reasoning identifiable in the request is counted. **Skills** includes recognized skill instructions, Skill tool results and `SKILL.md` content loaded through Read or read_file. These results are excluded from the tool result ranking. Call arguments still count toward tool calls.

Category shares are estimates based on visible content length, scaled to the input count including cache. Missing totals are estimated too. Empty cells represent available space when the request or provider configuration specifies a context limit. Otherwise the grid represents the entire input. Compacted history is counted only through the retained summary.

For metadata-only or incremental requests, the tab shows cumulative input, cache reads and writes, and output for the selected range. Enable body capture under **Settings → Logs** for future content analysis. Bodies may contain sensitive information.

See [Diagnostics and observability](../../configuration/observability/) for full retention, sidecar body limit, and archive details.
