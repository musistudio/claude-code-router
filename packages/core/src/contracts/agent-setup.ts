import { agentCatalog, type CatalogAgent } from "./agent-catalog";

export type ClientConnection = { root: string; apiKey: string; model: string; ids: string[] };

// Import URLs contain a scoped profile key. Only pass them to a local
// protocol handler, never to the UI, a log, or the user's clipboard.
export function clientImportUrl(agent: CatalogAgent, root: string, apiKey: string): string | undefined {
  const v1 = root + "/v1";
  const encode = (value: unknown) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))));
  const scheme = agentCatalog[agent].target;
  switch (agent) {
    case "aionui":
      return scheme + "?" + new URLSearchParams({ api_key: apiKey, base_url: v1, name: "miwu", platform: "custom" });
    case "cherrystudio":
      return scheme + "?v=1&data=" + encodeURIComponent(encode({ id: "miwu", baseUrl: v1, apiKey, name: "miwu", type: "openai" }));
    case "lody":
    case "cindy": {
      const modelsUrl = v1 + "/models";
      const data = encode({ kind: "custom", name: "miwu", id: "miwu", auth: { method: "apiKey", apiKey }, endpoints: [
        { protocol: "anthropic-messages", baseUrl: root, targets: ["claude-code"], modelsUrl },
        { protocol: "openai-responses", baseUrl: v1, targets: ["codex"], modelsUrl },
        { protocol: "openai-chat", baseUrl: v1, targets: agent === "lody" ? ["pi", "dsh", "kimi-code", "grok", "bub"] : ["pi"], modelsUrl }
      ] });
      return scheme + "?v=1&data=" + data.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    }
  }
}

export function fileContent(value: unknown): string {
  // JSON is also valid YAML, including arbitrary model names and API keys.
  return (typeof value === "string" ? value : JSON.stringify(value, null, 2)) + "\n";
}

export function editorProvider({ root, apiKey, ids }: ClientConnection, legacy: boolean) {
  const models = ids.map(id => ({
    id, name: id, url: root + "/v1/chat/completions", toolCalling: true, vision: false, maxOutputTokens: 8192,
    ...(legacy
      ? { maxInputTokens: 119808, requestHeaders: { "x-api-key": apiKey } }
      : { contextWindow: 128000, requestHeaders: { Authorization: "Bearer " + apiKey } })
  }));
  return legacy ? { name: "miwu", vendor: "customoai", models }
    : { name: "miwu", vendor: "customendpoint", apiType: "chat-completions", models };
}

// Shared provider schemas for private CLI homes and native file adapters.
export function setupFiles(agent: CatalogAgent, connection: ClientConnection): Record<string, unknown> {
  const { root, model, apiKey, ids } = connection;
  const baseUrl = root + "/v1";
  const url = baseUrl + "/chat/completions";
  const selected = "miwu/" + model;
  const models = ids.map(id => ({ id, name: id }));
  const byId = Object.fromEntries(ids.map(id => [id, { name: id }]));
  const provider = { baseUrl, apiKey, name: "miwu", api: "openai-completions", models };
  const env = { ANTHROPIC_BASE_URL: root, ANTHROPIC_AUTH_TOKEN: apiKey, ANTHROPIC_MODEL: model };
  const openCode = { model: selected, provider: { miwu: { npm: "@ai-sdk/openai-compatible", name: "miwu",
    options: { baseURL: baseUrl, apiKey }, models: byId } } };
  switch (agent) {
    case "juggler": return {
      "accounts.json": { version: 1, accounts: { "custom-miwu": { type: "openai-compatible", displayName: "miwu", settings: { baseURL: baseUrl } } } },
      "credentials.json": { "custom_custom-miwu_api_key": apiKey }
    };
    case "shelley": return { "custom-model.json": {
      display_name: model + " (miwu)", provider_type: "openai", endpoint: baseUrl, api_key: apiKey, model_name: model
    } };
    case "nextai-translator": return { "config.json": {
      provider: "OpenAI", apiURL: root, apiURLPath: "/v1/chat/completions", apiKeys: apiKey, apiModel: model
    } };
    case "openmausbot": return { "config.json": { instances: { miwu: {
      driver: "claudeAgent", displayName: "miwu", access: "custom", config: { requireApiKey: true, endpointModels: ids },
      environment: { ...env, ANTHROPIC_API_KEY: apiKey }
    } } } };
    case "zed": return { "settings.json": {
      language_models: { openai_compatible: { miwu: { api_url: baseUrl, available_models: ids.map(name => ({
        name, display_name: name, max_tokens: 128000, capabilities: { tools: true, chat_completions: true }
      })) } } }, agent: { default_model: { provider: "miwu", model } }
    } };
    case "vscode":
    case "vscode-insiders":
    case "vscodium":
      return { "chatLanguageModels.json": [editorProvider(connection, agent === "vscodium")] };
    case "zoo-code": return { "miwu-import.json": { providerProfiles: { currentApiConfigName: "miwu",
      apiConfigs: { miwu: { id: "miwu", apiProvider: "openai", openAiBaseUrl: baseUrl, openAiApiKey: apiKey, openAiModelId: model } } } } };
    case "copilot-jetbrains": return { "byok.json": {
      "miwu-provider-config": { groupName: "miwu", apiType: "chatCompletions" }, "miwu-api-key": apiKey,
      "miwu-models-config": Object.fromEntries(ids.map(id => [id, { deploymentUrl: url, isRegistered: true, name: id, toolCalling: true }]))
    } };
    case "air":
    case "air-ide":
      return { "miwu-opencode.json": { ...openCode, enabled_providers: ["miwu"] } };
    case "openchamber":
    case "kirocrew": return { "opencode.json": openCode };
    case "infinitary": return { "models.json": { providers: { miwu: { name: "miwu", baseUrl, api: provider.api, models } } } };
    case "aside":
    case "pi-roam":
    case "pencil":
      return { "models.json": { providers: { miwu: agent === "pencil" ? { ...provider, api: "openai-responses" } : provider } } };
    case "commandcode": return {
      "providers.json": { provider: { miwu: { name: "miwu", api: "openai-completions", baseURL: baseUrl, apiKey: false, models: byId } } },
      "settings.json": { model: selected }
    };
    case "oi": return { "config.json": { model: selected, providers: { miwu: {
      name: "miwu", api: "openai-completions", base_url: baseUrl, models: byId
    } } } };
    case "empryo": return { "config.json": { defaultModel: selected,
      providers: [{ id: "miwu", name: "miwu", baseURL: baseUrl, models: ids, modelsAPI: baseUrl + "/models" }] } };
    case "astrbot": return { "cmd_config.json": {
      provider_sources: [{ id: "miwu", provider: "openai", type: "openai_chat_completion", provider_type: "chat_completion",
        enable: true, key: [apiKey], api_base: baseUrl, timeout: 120 }],
      provider: ids.map(id => ({ id: "miwu/" + id, enable: true, provider_source_id: "miwu", model: id })),
      provider_settings: { default_provider_id: selected }
    } };
    case "qwenpaw": return {
      "miwu.json": { id: "miwu", name: "miwu", enabled: true, base_url: baseUrl, api_key: apiKey, chat_model: "OpenAIChatModel",
        is_custom: true, models: [], extra_models: models, snapshot_schema_version: 2 },
      "agent.json": { active_model: { provider_id: "miwu", model } }
    };
    case "grok-app": return { "config.toml": [
      "[models]", "default = " + JSON.stringify(selected),
      ...ids.flatMap(id => ['[model.' + JSON.stringify("miwu/" + id) + ']', 'model = ' + JSON.stringify(id), 'name = ' + JSON.stringify(id),
        'base_url = ' + JSON.stringify(baseUrl), 'api_key = ' + JSON.stringify(apiKey), 'api_backend = "responses"'])
    ].join("\n") };
    case "workbuddy-ai": return { "models.json": {
      models: models.map(m => ({ ...m, vendor: "miwu", apiKey, url, supportsToolCall: true }))
    } };
    case "paseo":
    case "orca": return { "settings.json": { env, model } };
    case "openpencil": return { "settings.json": { version: 1, builtin_agents: [{ id: "miwu", preset: "custom",
      display_name: "miwu", kind: "openai-compat", api_key: apiKey, model, models: ids.slice(0, 64), base_url: baseUrl, enabled: true }] } };
    case "craft-agents": return { "config.json": { defaultLlmConnection: "miwu", llmConnections: [{ slug: "miwu",
      name: "miwu", providerType: "pi_compat", authType: "none", baseUrl, customEndpoint: { api: provider.api }, models, defaultModel: model }] } };
    case "tuanjie-cowork": return { "settings.json": {
      customModelProviders: [{ id: "miwu", name: "miwu", baseUrl, apiKey, authType: "openai" }],
      customModels: [{ id: "miwu", model, providerId: "miwu", displayName: model, roles: ["model"], wireApi: "chat" }]
    } };
    case "liveagent": return { "config.json": { defaultProvider: "miwu", defaultModel: model,
      providers: { miwu: { ...provider, type: "codex", activeModels: null } } } };
    case "raycast": return { "providers.yaml": { providers: [{ id: "miwu", name: "miwu", base_url: baseUrl,
      api_keys: { miwu: apiKey }, models: models.map(m => ({ ...m, context: 128000, abilities: { tools: { supported: true } } })) }] } };
    case "deeptutor": return { "model_catalog.json": { services: { llm: {
      active_profile_id: "llm-profile-miwu", profiles: [{ id: "llm-profile-miwu", name: "miwu", binding: "custom",
        base_url: baseUrl, api_key: apiKey, api_version: "", extra_headers: {}, api_format: "openai_chat", wire_api: "chat_completions",
        models: [{ id: "llm-model-miwu", name: model, model }], active_model_id: "llm-model-miwu" }]
    } } } };
    case "t3code": return { "settings.json": { providerInstances: { miwu: { driver: "claudeAgent", displayName: "miwu", enabled: true,
      environment: Object.entries(env).map(([name, value]) => ({ name, value, sensitive: name.endsWith("TOKEN") })),
      config: { customModels: ids.map(slug => ({ slug, name: slug })) } } } } };
    case "hanako": return { "provider-catalog.json": { providers: { miwu: {
      display_name: "miwu", base_url: baseUrl, api: provider.api, api_key: apiKey, models
    } } } };
    case "open-code-review": return { "config.json": { provider: "miwu", model,
      custom_providers: { miwu: { protocol: "openai", url: baseUrl, api_key: apiKey, model } } } };
    case "openbot": return { "openbot-custom-providers-v1.json": {
      version: 1, providers: [{ id: "miwu", name: "miwu", baseUrl, models: models.slice(0, 64), secret: null }]
    } };
    default: throw new Error("No file adapter for " + agent);
  }
}
