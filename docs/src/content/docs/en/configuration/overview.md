---
title: Overview dashboard
pageTitle: Overview dashboard
eyebrow: Detailed configuration
lead: The Overview dashboard summarizes gateway usage, failure rates, model performance, route flows, and upstream account balances, with synchronized time-range, provider, and model filters.
---

## Toolbar filters and reset controls

Open **Workspace → Overview**. The top toolbar provides:

- **Time range**: Switch among **Today**, **24h**, **7d**, and **30d** (auto-polled every 5 seconds while visible; `Today` includes proxy traffic).
- **Provider and model filters**: Filter all charts by **All providers** and a cascading **All models** selector.
- **Reset statistics**: Destructive action (with confirmation) that clears overview usage events without deleting request logs or configuration.

## Customize the overview layout

Charts and balance cards share a four-column grid in **Overview**. Hover over an item and drag its top handle onto another item to reorder. Drag the lower-right corner to resize. Release to save or press Escape to cancel. You can also focus a handle with Tab and use the arrow keys. Narrow windows stack the same order in one column.

Use **Customize layout** to add a chart or balance card, choose a style or account, hide items or remove them. **Split accounts** turns a group into independent cards that can sit between charts. Split cards use a fixed selection that excludes future accounts. Click **Save layout** to apply dialog changes.

With a desktop-only installation, replace `miwu` with the `miwu-app` path from Settings. Run `miwu overview list` for the combined `layout` and `configRevision`. Positions start at 0 and include hidden items. Use `charts` and `widgets` to look up the properties of each ID.

- **Width × height** accepts 1 to 4 grid units on each axis. The four-column grid stacks in narrow windows. Scroll inside smaller cards to see overflow.
- **Style** offers 3D or flat heatmaps, request bars or a table, a model dial, donut or ranked bars, performance bubbles or a table, and a Sankey diagram or route table.
- **Group by** selects models or providers for heatmaps and request charts. **Default metric** selects requests, tokens or estimated cost for model mix and route flow. Automatic model mix starts with cost when spend is recorded and requests otherwise. In-chart switches are temporary.
- **Reset charts** restores the five charts and keeps your balances. **Reset layout** restores the charts and one all-accounts panel. Click **Cancel** to discard dialog edits.

```bash
miwu help overview --json
miwu overview list
miwu overview update account-balance --size 2:2 --position 1
miwu overview add model-mix --id token-share --metric tokens --variant donut --size 2:2 --position 2
miwu overview move token-share 0
miwu overview update request-heatmap --dimension provider --variant flat --size 4:2
miwu overview disable token-share
miwu overview enable token-share
miwu overview remove token-share --confirm
```

For a batch edit, save and edit just the `layout` array from `list`. Preview with `miwu overview layout @layout.json --dry-run`. Include every ID exactly once as a string or an object such as `{"id":"account-balance","size":"2:1"}`. Width and height range from 1 to 4. Unfiltered compact balances need at least `2:2`. Omit a size to keep it. Remove `--dry-run` and pass `--revision <configRevision>` to guard against concurrent edits.

Use `overview split account-balance --providers '["lab","other"]' --confirm` to separate two cards, substituting selectors from `balance list`. The `--order` flag only sorts accounts inside a group. Use `overview reset-charts --confirm` to restore the charts or `overview reset --confirm` to restore the full layout. Both keep usage history.

## Analytics views

Within the selected range and filters, attempts with the same request ID count as one client request. Rows without IDs count separately. A 503 followed by a 200 counts as one client request, two upstream attempts, one first-attempt failure and one recovery. The final success rate covers requests with a known outcome.

If all prices are missing, the dashboard shows **Unknown**. If some prices are missing, it shows the known subtotal and the number of unpriced attempts. An explicit zero price counts as priced.

The analytics board includes five synchronized charts covering traffic distribution, error rates, model share, latency/cost trade-offs, and route flows:

| Chart | Description |
| --- | --- |
| **Request heatmap** | Toggle between **Model** and **Provider** grouping and **3D** / **Flat** rendering; color-coded by failure rate (`<1%`, `1–2%`, `2–5%`, `≥5%`), with clickable buckets and rows. |
| **Requests and failures** | Hover or scrub to see upstream attempts and final failures for each time bucket. |
| **Model mix** | Compare model shares and rankings by upstream attempts, tokens or cost. |
| **Model performance** | Compare average latency and cost per 1,000 upstream attempts. Bubble area represents attempts. If pricing is incomplete, a table shows unknown unit costs for affected models. |
| **Route flow** | Explore `Client → Provider → Model` by attempts, tokens or cost. Click a node to highlight its paths. |

## Account balance grid

When providers enable **Fetch usage** under **Configuration → Provider Inspector → Usage**, Overview displays their live balance and subscription quota tiles:

- Shares the same tile variants as the Tray (`bar`, `compact`, `ring`, `arc`, `stacked`), with a per-tile manual refresh button.
- For Codex accounts with reset credits, expands credit details and lets you trigger **Codex manual reset credit** from a confirmation dialog.
- When no usage connectors are configured, displays a shortcut banner jumping directly to **Configuration**.

## Data sources and troubleshooting

- **Usage and chart metrics**: Persisted directly by the native RestAI gateway into `app-data/usage.sqlite`, even while request logs are turned off.
- **Cost estimates**: Calculated from per-model pricing (`modelMetadata`), the built-in `models.json` catalog, and optional pricing env overrides; models without pricing show no cost or zero.
- **Stale account balances**: Verify **Fetch usage** is enabled in **Provider Inspector → Usage**, credentials are valid, and test the response JSONPath mapping.
