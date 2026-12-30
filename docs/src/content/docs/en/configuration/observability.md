---
title: Diagnostics and observability
pageTitle: Diagnostics and observability
eyebrow: Detailed configuration
lead: Opt in to request logs and Agent session analysis in Diagnostics, configure body capture levels, inspect streaming metrics and route traces, and debug multi-step tool call chains.
---

## Toggles and defaults

New configurations keep request logs and session analysis **disabled by default** to minimize disk writes and avoid storing sensitive payloads unnecessarily:

| Setting | Default | Location | Behavior |
| --- | --- | --- | --- |
| **Request logs (`observability.requestLogs`)** | `false` (off) | **Settings → Logs** or **Diagnostics → Requests** | Enables session analysis and records per-request metadata, route trace, streaming metrics, and optional bodies. |
| **Log retention (`observability.requestLogRetentionDays`)** | 1 day | **Settings → Logs** | Choose 1, 3, 7, 14, or 30 days. |
| **Body capture (`observability.requestLogBodyCapture`)** | `none` (Metadata only) | **Settings → Logs** | Options: `none` (`Metadata only`), `errors` (`Errors only`), `all` (`All requests`). |

> Changing body capture affects only future requests and never purges historical logs. Overview usage statistics are recorded independently in `usage.sqlite` even when request logs are off.

## Request logs (Diagnostics → Requests)

With request logs enabled, open **Workspace → Diagnostics → Requests**:

- **Filters**: Full-text query, Status (`All` / `Success` / `Error`), Provider, Model, Credential (shown dynamically when a credential pool exists), Refresh, and page size (`10` / `25` / `50` / `100`).
- **Columns**: Time, Status, Stream indicator, Model (requested vs. resolved), Credential, Tokens, and Duration.
- **Expanded details**:
  - **Streaming experience metrics**: Headers ready, first signal, first text, output speed, P95 inter-chunk gap, and max stall.
  - **Route trace**: Matched rules, request rewrites, and fallback attempts.
  - Open **Request → Compare headers** to see the original agent headers alongside those dispatched on the final upstream attempt. Search by name or either value, or select **Only differences** to see added, removed and rewritten fields. Copy includes only the visible fields.
  - Open **Response** to inspect response headers. Both body viewers support filtering JSON trees and plain text.

Header comparison works with metadata-only logging. WebSocket turns share the handshake headers for their connection. The gateway redacts credentials, cookies and other sensitive values before storage. Two redacted values cannot be compared for equality. Older logs without an upstream snapshot show only the recorded headers.

### Retention and large-body storage

- **Per-side body limit**: Default `50 MiB` (`observability.requestLogMaxBodyBytes`). Payloads larger than `160 KiB` spill automatically into sidecar files under `app-data/request-log-bodies/` to keep `request-logs.sqlite` compact.
- **Log cleanup**: By default, request logs cover the last 24 hours. Reads and writes periodically remove expired logs and associated bodies. Session summaries are retained separately for 30 days.

## Session analysis (Diagnostics → Sessions)

With request logs enabled, open **Workspace → Diagnostics → Sessions**:

- Filter by any of the **11 supported agents** (plus unknown clients) and range (`24h`, `7d`, `30d`).
- Analysis scans the newest 5,000 requests in the range and displays a warning when truncated. Search and error filters cover all sessions in this sample. The list shows 100 at a time.
- Daily cleanup retains up to 30 days of metadata for requests recorded while session analysis was enabled. This includes timestamps, session identifiers, client, endpoint, model, status, duration, usage and cost. Earlier days have no bodies, error text or full headers. Requests identified only by a session ID in a truncated body may appear separately after cleanup. Tool and conversation details require same-day captures.
- Click a session to open **Trace Detail** with three tabs:
  1. **Call chain**: Waterfall timeline of LLM calls and tool executions.
  2. **Session Trajectory**: Searchable collapsible turn tree with a right-hand `preview` / `raw` detail inspector.
  3. **Session Records**: Chronological table of requests in that session with direct links to full request details.

The context archive database (`app-data/context-archive.sqlite`) defaults to `30` days retention (`contextArchive.retentionDays`). To disable raw trace spooling entirely, set `MIWU_RAW_TRACE_ENABLED=0`.
