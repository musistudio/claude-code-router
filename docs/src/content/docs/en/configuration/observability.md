---
title: Logs and observability
pageTitle: Logs and observability
eyebrow: Detailed configuration
lead: "This page is the configuration reference for logging and observability: configure Request logs and Agent observability to inspect request details, execution traces, tool calls, tool results, and performance. For first-run verification of the pipeline, see [Enable logging and observability](../../guides/observability/)."
---

## How to enable

Open **Settings → Logs & Observability**:

1. Enable **Request logs** to record CCR request details.
2. Enable **Agent observability** to populate the Observability page with agent execution traces.

## View the Observability page

Enable **Agent observability** when you need to inspect an agent's execution trace and performance. The Observability page shows which step called which tool, what result the tool returned, how long each step took, and where an agent may have stalled or failed.

It helps diagnose agents getting stuck, unexpected tool results, slow steps, or context flow that does not match expectations. Request logs provide the request body, response body, and error details for individual model requests.

## Request logs

Request logs record model request details passing through CCR, including request time, request ID, client, path, requested model, resolved provider and model, credential, status code, success state, duration, tokens, cost estimate, request headers, request body, response headers, response body, and errors.

The Logs page supports filtering by status, provider, model, credential, request ID, model name, request body, or response body. A single record shows the main request and response fields, including `request model`, `resolved provider`, `resolved model`, status code, response body, errors, duration, tokens, and cost estimate.

Regular request logs are kept locally for the current day by default. Set `requestLogRetentionDays` to `N` to also keep the `N` previous local days; the next request-log read or write cleans up rows older than that cutoff, and a changed value applies on the next read or write. Request and response bodies are kept with their rows, so a longer retention period uses more disk. These logs are useful for troubleshooting, not long-term audit archiving.

## Body capture and sampling

Request body / response body logging is governed by four low-level config options (the defaults fit most cases):

| Option | Default | Description |
| --- | --- | --- |
| `requestLogBodyCapture` | `all` | Whether to record request and response bodies: `all` records all, `errors` records bodies only for failed requests, `none` records no bodies. |
| `requestLogMaxBodyBytes` | `52428800` (50 MiB) | In-memory body capture and preview budget for a single request or response body. File-backed raw trace bodies can exceed this limit; the full body is stored in sidecar storage and loaded on demand from the Logs page. |
| `requestLogRetentionDays` | `0` | Number of previous local days of request logs to keep, from `0` to `3650`. `0` keeps only the current local day. Longer retention also keeps request and response bodies from those days, using more disk. |
| `requestLogSuccessSampleRate` | `1` | Sampling rate for successful requests, between `0` and `1`. `1` records all, `0.1` records roughly one in ten. |
