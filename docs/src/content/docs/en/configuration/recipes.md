---
title: Recipes
pageTitle: Recipes
eyebrow: Detailed configuration
lead: Reuse and share providers, routing rules, Fusion virtual models, and Agent profiles via declarative JSON recipes or secret-free `miwu://recipe` links, with typed input binding, diff preview, simulation, and one-click rollback.
---

## Using Recipes in the UI

Open **Workspace → Configuration** and click **Recipes** in the top action bar:

- **Browse by kind**: Filter bundled recipes across **Providers**, **Routing**, **Virtual models**, and **Profiles** (built-in catalog includes `coding`, `long-context`, `backup`, `review`, `codex-local`, and `openai`).
- **Import & export**: Open a local JSON file (up to `512 KiB`), paste JSON or a `miwu://recipe` link, or export any existing provider, routing rule, virtual model, or profile as a secret-free JSON recipe.
- **Bind inputs & preview**: Bind declared `inputs` (`model` or `tool`) to your local models or MCP tools, then click **Preview changes** to inspect exact diff lines, warnings, global fallback updates, and the resolved spec (routing recipes also include an embedded **Route preview** simulator).
- **Apply & undo**: Confirm with the preview token to persist changes, or click **Undo last apply** to roll back to the pre-apply checkpoint.

## Capabilities and security boundaries

Recipes are validated against a closed Draft-07 JSON Schema (`additionalProperties: false`). Credentials, authentication, routing execution, retries, and persistence remain under miwu's control:

| Recipe `kind` | What it can declare | Review before applying |
| --- | --- | --- |
| `provider` | Public HTTPS endpoint, protocols, models, pricing, capabilities, limited tuning params, and usage mappings | Endpoint host, same-origin account lookup paths, and provider identity; add credentials locally after import |
| `routing` | Condition or model-prefix rules, allowlisted request-body rewrites, rule-level or global fallback | Rule order, cost, and backup targets; explicit global fallback replaces the existing strategy |
| `virtual-model` | Fusion alias, base model, instructions, built-in or internal tools, and execution mode | Full instructions and internal tool list (internal tools require `tool_loop` and may cause side effects) |
| `profile` | Composed provider, virtual model, profile routing, and model allowlist | Creates **miwu-scoped** profiles only; never alters global client settings |

- **Disallowed capabilities**: Recipes **cannot** add route scripts (`rule.type` is restricted to `condition` and `model-prefix`), local processes, environment variables, plugins, MCP server definitions, arbitrary auth headers (`extraHeaders` limited to `X-Team`, `HTTP-Referer`, `X-Title`, `anthropic-version`), or arbitrary body rewrites (`rewrite.key` allowlisted to model and safe inference parameters).
- **Usage connectors**: Restricted to `standard`, same-origin `GET` `http-json`, and `local-estimate`.
- **Placeholders**: `inputs` may appear only as full placeholders (such as `${primary}`) in typed reference slots (target model, base model, fallback model, profile model, model rewrite value, or internal tool name)—never interpolated into URLs or instruction text.

## Using Recipes from the CLI

All commands print formatted JSON to stdout; `<file>` accepts `-` for stdin:

```sh
# Inspect available local models and current undo token
miwu capabilities

# Print the Draft-07 recipe JSON Schema
miwu schema

# List bundled and custom catalog recipes
miwu recipe catalog

# Inspect, validate, and preview a recipe (config diff aliases recipe preview)
miwu recipe inspect examples/recipes/coding.json
miwu recipe validate examples/recipes/codex-review.json --bind primary=OpenAI/gpt-5.2
miwu recipe preview examples/recipes/coding.json --bind primary=OpenAI/gpt-5.2
miwu config diff examples/recipes/coding.json --bind primary=OpenAI/gpt-5.2

# Explain routing behavior locally before applying
echo '{"model":"coding-demo","messages":[]}' | miwu routing explain - \
  --recipe examples/recipes/coding.json --bind primary=OpenAI/gpt-5.2

# Apply using the preview token
miwu recipe apply examples/recipes/coding.json --bind primary=OpenAI/gpt-5.2 --token PREVIEW_TOKEN

# Export existing config as a shareable recipe (secrets stripped)
miwu recipe export routing coding-alias > coding-export.json

# Roll back the last applied recipe using capabilities.undo
miwu config rollback --token UNDO_REVISION
```

> miwu keeps the latest recipe checkpoint. Changes to the overview and tray layouts, theme or gateway keys preserve it. Other configuration changes invalidate it. Rollback leaves completed requests, charges and tool actions in place. After a CLI change or rollback, restart a running standalone gateway to load the updated configuration.

## Sharing and custom catalogs

- **Secret-free share links**: Use the share button in **Provider Inspector** or **Model Inspector** to copy a `miwu://recipe?payload=...` link. miwu rejects payloads containing secret patterns (`sk-`, `Bearer `, `api_key`, etc.); still review descriptions, model names, instructions, and URL paths before sharing.
- **Custom remote catalog**: Set `MIWU_RECIPE_CATALOG_URL` before launching miwu to a public HTTPS JSON array (max `128` items, `128 KiB`). Duplicate IDs, invalid entries, or download failures safely fall back to the bundled catalog, and remote items are never auto-applied.
