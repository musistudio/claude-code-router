---
title: Provider config
pageTitle: Provider config
eyebrow: Detailed configuration
lead: "Add and manage upstream model providers in CCR: import local agent sign-ins, configure the protocol, API endpoint, model list, and credential pool, and set up account usage fetching. Use this page when adding or adjusting a provider."
---

## Import local agent login

When you add a provider, CCR scans for reusable local agent login state. If usable credentials are found, the add dialog shows the matching import entry. Importing creates a normal provider plus provider plugins, so CCR can reuse the local agent authorization without requiring a pasted API key.

### Claude Code

Claude Code import reads local Claude Code OAuth credentials. When a usable access token is available, CCR can import it as a `Claude Code API` provider.

After import:

1. The protocol is `anthropic_messages`.
2. The default model list includes `claude-sonnet-5`; you can later add or remove models in the provider model list.
3. CCR creates OAuth provider plugins that convert requests to use the Claude Code login state.
4. Account usage uses the Anthropic OAuth usage endpoint, so quota state can appear in the provider list, tray, and account panels.

If CCR only detects login traces but no usable access token, the import entry shows why it cannot be imported. Re-authenticate in Claude Code, then return to CCR and add the provider again.

### Codex

Codex import reads the local Codex auth file and model cache. When a Codex access token or refresh token is available, CCR can import it as a `Codex API` provider.

After import:

1. The protocol is `openai_responses`.
2. The API endpoint points to the Codex backend. The model list always includes at least `gpt-5-codex` and also merges models and display names from the local model cache.
3. CCR creates Codex OAuth provider plugins and refreshes access credentials when needed.
4. Account usage reads Codex quota, balance, and token-stat endpoints.

After import, select `Codex API/model-name` in routing or Agent Profiles. If the model cache is stale, open Codex first so it refreshes the model list, then return to CCR to import again or edit the models.

### ZCode

ZCode import reads provider API keys, API endpoints, and model lists from local ZCode config. It can be imported as a `ZCode API` provider only when CCR finds a usable provider key and Base URL.

After import:

1. The protocol is `anthropic_messages`.
2. Models come from local ZCode config first; if none are configured, CCR uses the ZCode runtime cache or default models.
3. CCR creates API-key provider plugins that use the key from local ZCode config for request authentication.
4. If the API endpoint matches a built-in CCR preset, account usage settings are reused from that preset.

If CCR detects ZCode login state but no usable provider API key, the import entry remains unavailable. Configure a usable model provider in ZCode first, then return to CCR and add the provider.

### Kimi CLI

Kimi CLI import reads a managed OAuth login or API key from local Kimi config (default `~/.kimi-code/config.toml`). When a usable credential is available, CCR can import it as a `Kimi CLI API` provider.

After import:

1. The protocol is `openai_chat_completions`.
2. Models come from the Kimi config first; if none are configured, CCR falls back to the default model `kimi-for-coding`.
3. CCR creates an OAuth or API-key provider plugin based on the credential type, reusing the Kimi login to access the upstream service.

If CCR detects login traces but no usable OAuth token, the import entry shows why. Run `/login` in Kimi CLI, then return to CCR and rescan.

### OpenCode

OpenCode import reads the local authentication file together with OpenCode's config and cached model catalog. CCR treats the catalog provider IDs `opencode` and `opencode-go` as separate services, so overlapping model names do not cause a Go subscription to be imported as Zen.

Credentials resolve in this order per provider ID: OpenCode config (`provider.opencode` or `provider.opencode-go` `options.apiKey`, with `{env:VAR}` and `{file:path}` references), `OPENCODE_AUTH_CONTENT`, OpenCode's `auth.json`, then environment variables. `OPENCODE_API_KEY` follows OpenCode's catalog behavior and applies to both Zen and Go; CCR also accepts `OPENCODE_GO_API_KEY` as a Go-specific override.

After import:

1. Zen keeps its configured or cached endpoint, defaulting to `https://opencode.ai/zen/v1`. Public zero-cost Zen models can still be imported without a login.
2. OpenCode Go uses its own catalog entry and endpoint, defaulting to `https://opencode.ai/zen/go/v1`, and uses the `opencode-go` credential resolved as described above.
3. Model IDs and display names come from the matching OpenCode provider catalog. Each model is grouped under the protocol declared by its AI SDK package, including mixed OpenAI Responses, Chat Completions, Anthropic, and Gemini catalogs.
4. For requests sent to the official OpenCode Go endpoint, CCR forwards `x-claude-code-session-id` (or the legacy `x-claude-session-id`) as `x-opencode-session`. If the client supplies neither header, CCR uses the request's `metadata.user_id` when present and otherwise a stable `ccr-<uuid>` generated once per process, which is a last-resort value for clients that send no session identity; explicit `x-opencode-session` configuration takes precedence. This header is not added to Zen or unrelated providers.
5. CCR preserves the coding agent's `User-Agent` and accepts both OpenAI-compatible `prompt_tokens_details.cached_tokens` and DeepSeek-native `prompt_cache_hit_tokens` on Go Chat responses. If the upstream omits both fields, cache-read usage is unavailable and CCR does not estimate it from the prompt size.
6. OpenCode Go account usage reads `GET https://opencode.ai/zen/go/v1/usage` with the imported `opencode-go` key and shows the 5-hour, weekly, and monthly windows as remaining percent. Zen has no equivalent account usage endpoint, so only Go is fetched automatically.

If OpenCode Go is unavailable or does not appear as an import option, connect `OpenCode Go` in OpenCode first and let OpenCode refresh its local model cache, then return to CCR and rescan.

## Main fields

| Field | Capability |
| --- | --- |
| Select preset provider | Applies a built-in provider template, including default endpoint, supported protocols, default models, icon, provider website, and sometimes account usage settings. Choose `Other / custom API endpoint` for any OpenAI, Anthropic, or Gemini compatible upstream. |
| Name | Internal CCR display name. It is also used by routing, model selectors, logs, and config references. Names must be unique. |
| API endpoint | Upstream API base URL. It controls where requests are sent, and is also used for protocol probing, model discovery, icon detection, and safety checks. Preset providers hide it by default while adding, but it can be overridden in Advanced settings. Custom providers must provide it. |
| API key | Default provider credential. When the credential pool is empty, model requests use this key. Protocol probing, model discovery, connection checks, and default usage fetching also use it. Only use a key issued for the selected endpoint. |
| Models | Model IDs exposed by CCR. Routing rules, Agent Config model selectors, the model catalog, and client `/models` responses all use this list. |
| Search models / All / Clear | When CCR can discover models from the upstream or catalog, you can search, select all, clear, and choose models. Selected models are saved to the provider. |
| Custom models | Manually adds model IDs that discovery did not return. Use this when the provider lacks a `/models` endpoint or a new model is not in the catalog yet. |
| Detect protocols | After selecting or entering models, verify each model’s protocols and save the working endpoints. |
| Check Connection | Test selected models with real requests after choosing protocols manually. |
| Models to check | Model selection inside the connection-check confirmation dialog. Use it to test only some models. |
| Check results | Shows whether each model is available, which protocol matched, and the upstream diagnostic message. Results are diagnostic. Add models through the main model selection when you want them saved. |

## Detect protocols per model

Entering the endpoint and credentials fetches the model list. After selecting models, click **Detect protocols** to send short inference requests for the candidate protocols. CCR records a protocol only when it receives a valid inference response in that format. Each model needs at least one verified protocol to save. CCR then routes requests using the protocols and endpoints saved for that model.

Each model can trigger multiple requests. Even with limited output, these can incur charges or count against quotas. Automatic detection tests chat protocols only and does not generate images or videos. Expand a model to review failures, retry, or remove the model. You can also turn off automatic detection, choose protocols manually, and use **Check Connection** to test a subset of models.

When editing a provider, **Detect new models** tests only newly added models. Existing models keep their saved protocols. **Retry unverified models** retries only the failures. **Detect again** retests all selected models. Changing the endpoint, credentials, or extra request fields requires fresh verification.

For providers with per-model protocols, **Auto fetch latest models** refreshes the list every 10 minutes without sending inference requests. To enable a new model, select it in the editor and detect its protocols.

## Credentials

`API key` is the simplest single-key setup. For multiple upstream keys, expand `Credential pool` in Advanced settings.

| Field | Capability |
| --- | --- |
| Show credential settings | Expands or collapses credential pool editing. Collapsing does not remove saved credentials. |
| Import JSON | Imports credentials from a JSON file. CCR accepts a top-level array, or an object with a `credentials`, `keys`, or `apiKeys` array. |
| Add key | Adds one upstream API key row. |
| Enable | Controls whether this credential participates in request forwarding and usage fetching. Disabled credentials are kept but not selected. |
| Name | Display name for the credential. It appears in account usage, logs, and diagnostics, so use a recognizable purpose or quota source. |
| API key | The actual key sent to the upstream for this credential. When a credential pool is configured, CCR expands enabled credentials into internal upstream targets and prefers the pool over the main form API key for model requests. |
| Remove | Deletes the credential row. |
| Advanced key options | Expands per-key scheduling and limit fields. |
| Priority | Credential priority. Lower numbers are tried first. If omitted, the row order is used. |
| Weight | Tie-break weight among credentials with the same priority and similar usage. Higher numbers are preferred. Defaults to `1`. |
| Limits JSON | Local limit rules for this key. CCR tracks request, token, or image usage windows and skips a key once it would exceed its limit, then tries another key on the same provider. |

Common `Limits JSON` fields:

| Field | Meaning |
| --- | --- |
| `rpm` / `rph` / `rpd` | Max requests per minute / hour / day |
| `tpm` / `tph` / `tpd` | Max tokens per minute / hour / day |
| `ipm` / `iph` / `ipd` | Max images per minute / hour / day |
| `maxRequests` + `windowMs` | Max requests in a custom time window |
| `maxTokens` + `quotaWindowMs` | Max tokens in a custom time window |

Example:

```json
{
  "rpm": 60,
  "tpm": 100000
}
```

The credential pool is an upstream provider key pool. It is separate from the client access keys configured on the API Keys page.

## Usage fetching

`Fetch usage` lets CCR show balance, subscription quota, status, and messages in the provider list, tray, and account panels. It does not affect whether models can be requested.

| Field | Capability |
| --- | --- |
| Fetch usage | Enables or disables account usage fetching for this provider. |
| Usage mode | Usage connector mode. `Standard usage endpoint` uses CCR standard account endpoints; `HTTP JSON request` maps a custom JSON endpoint; `Browser request` uses CCR's in-app browser login state to run a browser-side request and map the JSON response; `Raw connector JSON` edits the connector array directly. |
| Refresh interval ms | Usage refresh interval in milliseconds. Empty uses the default interval. The minimum effective interval is 30000ms. |

### Standard usage endpoint

This mode tries provider-hosted CCR account endpoints such as `/.well-known/ccr/account` and `/v1/account/limits`. It is best for providers or presets that already implement CCR's standard account format.

### HTTP JSON request

Use this mode when the provider has a balance or quota endpoint that returns a custom JSON shape.

| Field | Capability |
| --- | --- |
| Method | Usage request method, `GET` or `POST`. |
| Usage request URL | Usage endpoint URL. It can be a full URL. The request includes the provider API key unless changed through raw connector JSON. |
| Headers | Extra headers for the usage endpoint. Avoid hard-coding sensitive auth headers here; prefer provider API key auth. |
| Body | `POST` request body. Must be valid JSON. |
| Balance remaining field | JSON path for remaining balance. |
| Balance total field | JSON path for total balance or total credits. |
| Balance used field | JSON path for used balance. |
| Balance unit | Balance unit, such as `USD`, `CNY`, or `%`. |
| Subscription remaining field | JSON path for remaining subscription, token, quota, or package amount. |
| Subscription limit field | JSON path for subscription, token, quota, or package limit. |
| Subscription reset field | JSON path for reset time. It may resolve to an ISO string, seconds timestamp, or milliseconds timestamp. |
| Subscription unit | Subscription unit, such as `tokens`, `requests`, or `hours`. |
| Status field | JSON path for account status. Supported values are `ok`, `warning`, `critical`, `error`, and `unsupported`. |
| Message field | JSON path for account message. Useful for provider errors, plan notes, or risk-control messages. |
| Test usage request | Requests and parses the usage endpoint before saving. |
| Response fields | Lists selectable paths from the response. Buttons such as `Balance rem`, `Balance total`, `Balance used`, `Sub rem`, `Sub limit`, and `Reset` fill the matching field. |

### Browser request

Use this mode when the usage endpoint depends on a website login session, cookies, or localStorage. It is saved as the underlying `webcontent-json` connector and is available only in CCR Desktop. The endpoint response must still be JSON so the fields below can map it with CCR's lightweight JSONPath syntax.

| Field | Capability |
| --- | --- |
| Browser login URL | Login page opened by `Open login browser`. The session is stored in CCR's in-app browser partition. |
| Browser storage origin | Origin loaded by the hidden browser before the request. This is the origin used to read `localStorage` and `sessionStorage`. Empty uses the browser login URL origin, then falls back to the usage request URL origin. |
| Fetch credentials | Browser `fetch` credentials mode: `omit`, `include`, or `same-origin`. Use `omit` when authentication is sent through token headers and the API returns `Access-Control-Allow-Origin: *`; use `include` only when cookies are required and the API returns the exact website origin. |
| Browser timeout ms | Timeout for loading the origin and running the account request. Empty uses the default. |
| Browser header templates | Dynamic headers rendered in the hidden browser before `fetch`. Values can reference `${localStorage.key}`, `${sessionStorage.key}`, or bracket keys such as `${localStorage["access-token"]}`. |
| Open login browser | Opens CCR's in-app browser so the user can sign in before testing. |
| Import from Chrome | Creates a Chrome login-state import job for the login URL, storage origin, and usage request URL domains, then writes cookies/localStorage into CCR's in-app browser partition. |

Browser requests do not send the provider API key. CCR runs `fetch` inside the in-app browser from the browser storage origin, renders dynamic headers there, and applies the selected browser credentials mode. The usage request URL may be on another origin when that API allows the website origin through CORS.

When `browser.credentials` is omitted, CCR defaults to `omit` if `browser.headerTemplates` is configured, otherwise it keeps the legacy cookie-oriented default `include`.

Example raw connector for a site that stores an access token in `localStorage`:

```json
{
  "type": "webcontent-json",
  "endpoint": "https://api.vendor.example.com/account",
  "browser": {
    "credentials": "omit",
    "loginUrl": "https://vendor.example.com/login",
    "partition": "built-in-browser",
    "requestOrigin": "https://vendor.example.com",
    "headerTemplates": {
      "authorization": "Bearer ${localStorage.accessToken}"
    }
  },
  "mapping": {
    "meters": [
      {
        "id": "balance",
        "kind": "balance",
        "label": "Balance",
        "remaining": "$.balance.remaining",
        "unit": "USD"
      }
    ]
  }
}
```

Field paths use CCR's lightweight JSONPath syntax:

| Syntax | Meaning |
| --- | --- |
| `$` | Whole response object |
| `$.balance.remaining` | Object field |
| `$.items[0].value` | Array index |
| `$["weird-key"]` | Field name with special characters |
| `$.limits[?(@.type=="TOKENS")].remaining` | First array item matching simple equality filters |
| `100 - $.data.percentage` | Numeric subtraction expression, often used to convert used percent into remaining percent |

### Raw connector JSON

`Connectors JSON` edits the `account.connectors` array directly for more complex provider setups.

| Connector type | Capability |
| --- | --- |
| `standard` | Uses CCR standard account endpoints. |
| `http-json` | Requests a JSON endpoint and maps balance, subscription, status, and message fields. |
| `webcontent-json` | Uses CCR Desktop's in-app browser login state to run a browser-side request and map the JSON response. The UI exposes this as `Browser request`. |
| `plugin` | Calls an account usage connector registered by an installed plugin. |
| `local-estimate` | Shows estimated quota from local time-window config without a remote request. |

`Insert example` fills an example connector array containing `standard`, `http-json`, `webcontent-json`, `plugin`, and `local-estimate` connectors.

### Local model usage and pricing

Local compatible services such as llama.cpp also group token usage under the configured provider name. Runtime protocol and credential aliases are normalized to that name. A GGUF filename alias usually has no cloud catalog price. To calculate custom costs, set `inputUsdPerMillionTokens` and `outputUsdPerMillionTokens` in the model metadata's `pricing` object; both are USD per million tokens. Set both to `0` to explicitly record no API charge. Without a configured price, CCR does not infer hardware, electricity, or hosting costs. Existing historical records are not automatically rewritten.

### Deferred tool loading compatibility

In the provider's advanced settings, turn off **Deferred tool loading** if its API rejects `defer_loading` because it has no deferred loader. This saves `supportsDeferredTools: false`. CCR removes that flag from tool declarations for attempts sent to this provider, including nested namespace tools, while preserving the full tool definitions and their input schemas. The default is enabled. Fallback providers retain their own setting.
