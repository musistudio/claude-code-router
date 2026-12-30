import { createHash } from "node:crypto";
import path from "node:path";
import { privateClientLaunch } from "./managed/private";
import { antigravityGatewayEnv } from "../antigravity/launch";
import { scienceExecutable } from "./science";
import { fxSettings } from "./fx";
import { localAddress } from "./managed/endpoint";
import { managedExecutable } from "./managed/executables";
import { cursorEnvironment } from "./managed/system";
import { clientPaths } from "./managed/paths";
import { supportsPrivateEditorData, hasGlobalCatalogHome, catalogBinaryKey, catalogClient, isCatalogAgent, isManagedAgent } from "../../contracts/agent-catalog";
import { availableGatewayModelIds, type AppConfig, type ProfileConfig } from "../../contracts/app";
import { endpoint } from "../../gateway/core-runtime/supervisor";
import type { ProfileLaunchPlan } from "../../profiles/launch-core";
import { profileAllowedModels } from "../../profiles/model-allowlist";
import { setupFiles, type ClientConnection } from "../../contracts/agent-setup";

export function catalogProfileDir(configDir: string, profile: ProfileConfig) {
  // IDs can contain slashes, dots and non-ASCII characters. Keep each home
  // distinct even if two IDs have the same filesystem-safe representation.
  const key = createHash("sha256").update(profile.id).digest("hex").slice(0, 24);
  // Leave room for Avibe’s Unix socket name under the platform path limit.
  if (profile.agent === "avibe" || profile.agent === "shelley") return path.join(configDir, profile.agent === "avibe" ? "av" : "sh", key.slice(0, 18));
  return path.join(configDir, "profiles", key, profile.agent);
}

type ClientSettings = {
  env: Record<string, string>;
  files?: Record<string, unknown>;
  args?: string[];
  bridge?: import("./local-bridge").BridgeConfig;
};

export function catalogConnection(config: AppConfig, profile: ProfileConfig, token: string): ClientConnection {
  const client = catalogClient(profile.agent);
  if (!client && !hasGlobalCatalogHome(profile.agent)) throw new Error("Unknown catalog agent.");
  const label = client?.name ?? profile.agent;
  const root = endpoint(config.gateway.host, config.gateway.port);
  const allowed = profileAllowedModels(profile) ?? availableGatewayModelIds(config);
  const model = profile.model.trim() || allowed.find(id => id.startsWith(config.preferredProvider + "/")) || allowed[0];
  if (!model) throw new Error(label + " needs a model.");
  const ids = Array.from(new Set([model, ...allowed]));
  if (!token.trim()) throw new Error(label + " requires a profile API key.");
  return { root, model, ids, apiKey: token };
}

export function catalogSettings(configDir: string, config: AppConfig, profile: ProfileConfig, token: string): ClientSettings {
  const { agent } = profile;
  const client = catalogClient(agent);
  if (!isCatalogAgent(agent) && !(profile.scope === "global" && hasGlobalCatalogHome(agent))) throw new Error("Unknown catalog agent.");
  const home = catalogProfileDir(configDir, profile);
  const dir = (...parts: string[]) => path.join(home, ...parts);
  const connection = catalogConnection(config, profile, token);
  const { root, model, ids } = connection;
  const v1 = root + "/v1";
  if (client?.mode === "managed") throw new Error("This client uses managed settings.");

  const models = ids.map(id => ({ id, name: id }));
  const selected = "miwu/" + model;
  const common = { baseUrl: v1, apiKey: token };
  const openai = { OPENAI_BASE_URL: v1, OPENAI_API_KEY: token, OPENAI_MODEL: model };
  const anthropic = { ANTHROPIC_BASE_URL: root, ANTHROPIC_API_KEY: token, ANTHROPIC_AUTH_TOKEN: token, ANTHROPIC_MODEL: model };
  const pi = { providers: { miwu: { ...common, api: "openai-completions", models } } };
  const defaults = { defaultProvider: "miwu", defaultModel: model };
  const toml = (value: string) => JSON.stringify(value);
  const single = (env: Record<string, string>, file: string, content: unknown): ClientSettings => ({ env, files: { [file]: content } });
  if (profile.scope === "global") {
    switch (agent) {
      case "antigravity": {
        const env = antigravityGatewayEnv(config, profile, token);
        const models = env.AGY_LLM_GATEWAY_MODELS.split(",");
        return single({}, "config.json", {
          gateway: { enabled: true, url: env.AGY_LLM_GATEWAY_URL, apiKey: token, wireProtocol: "openai",
            customHeaders: JSON.parse(env.AGY_LLM_GATEWAY_HEADERS) },
          models: { defaultModelId: models[0], list: models.map(modelId => ({ modelId })) }
        });
      }
      case "muse": return single({}, "settings.json", {
        schema_version: 1, model, endpoint_transport: { base_url: localAddress(root, agent, token) + "/v1", auth: "none" }
      });
      case "fx": return single({}, "settings.json", fxSettings(localAddress(root, agent, token), model, ids));
      case "pi": return { env: {}, files: {
        "models.json": { providers: { miwu: { ...common, api: "openai-responses", authHeader: true, models } } },
        "settings.json": defaults
      } };
      case "kimi": return single({}, "config.toml", {
        default_model: selected, providers: { miwu: { type: "openai", base_url: v1, api_key: token } },
        models: Object.fromEntries(ids.map(id => ["miwu/" + id, { provider: "miwu", model: id, max_context_size: 128000 }]))
      });
      case "grok": return single({}, "config.toml", {
        models: { default: selected }, features: { campaigns: false },
        model: Object.fromEntries(ids.map(id => ["miwu/" + id, { model: id, name: id, base_url: v1, api_key: token, api_backend: "chat_completions" }]))
      });
      case "goose": return { env: {}, files: {
        "custom_providers/miwu.json": { name: "miwu", display_name: "miwu", engine: "openai", api_key_env: "",
          base_url: v1, headers: { Authorization: "Bearer " + token }, requires_auth: false, dynamic_models: false,
          models: ids.map(name => ({ name, context_limit: 128000 })) },
        "config.yaml": { GOOSE_PROVIDER: "miwu", GOOSE_MODEL: model, active_provider: "miwu", providers: { miwu: { configured: true, model } } }
      } };
      case "ante": return { env: {}, files: {
        "catalog.json": { providers: { miwu: { display_name: "miwu", base_url: localAddress(root, agent, token) + "/v1",
          wire_style: "OpenAiCompatible", preferred_models: ids.map(id => ({ id, display_name: id, context_limit: 128000, max_tokens: 8192 })) } } },
        "settings.json": { provider: "miwu", model }
      } };
    }
  }
  switch (agent) {
    case "claude-desktop":
      return single({}, "settings.json", { env: { ANTHROPIC_BASE_URL: root, ANTHROPIC_AUTH_TOKEN: token }, model });
    case "claude-science":
      if (profile.scope === "global") return { env: {} };
      return { env: { HOME: home, USERPROFILE: home, CFFIXED_USER_HOME: home, XDG_CONFIG_HOME: dir(".config"),
        APPDATA: dir("roaming"), LOCALAPPDATA: dir("local") }, args: ["serve"], bridge: { ...connection, agent, home } };
    case "fx":
    case "muse":
      return { env: {}, bridge: { ...connection, agent, home } };
    case "dim":
      return { env: { DIMCODE_HOME: home, DIM_BASE_URL: v1, DIM_API_FORMAT: "openai-compatible", DIM_API_KEY: token, DIM_MODEL: model,
        DIM_MAX_CONTEXT_TOKENS: "128000", DIM_MAX_OUTPUT_TOKENS: "8192" } };
    case "atomcode":
      return single({ ATOMCODE_HOME: home }, "config.toml", [
        "default_provider = " + toml(selected), "default_model = " + toml(selected),
        "[provider_accounts.miwu]", 'provider = "openai-compatible"', "base_url = " + toml(v1), "api_key = " + toml(token),
        ...ids.flatMap(id => ["[models." + toml("miwu/" + id) + "]", 'account = "miwu"', "model = " + toml(id), "context_window = 128000"])
      ].join("\n"));
    case "ante":
      return { env: { ANTE_HOME: home, MIWU_API_KEY: token }, files: {
        "catalog.json": { models: {}, providers: { miwu: {
          display_name: "miwu", base_url: v1, wire_style: "OpenAiCompatible", auth: { bearer: { env_key: "MIWU_API_KEY" } },
          preferred_models: ids.map(id => ({ id, display_name: id, context_limit: 128000, max_tokens: 8192 }))
        } } },
        "settings.json": { provider: "miwu", model }
      } };
    case "reasonix":
      return single({ REASONIX_HOME: home, MIWU_API_KEY: token }, "config.toml", [
        "default_model = " + toml(selected), "[[providers]]", 'name = "miwu"', 'kind = "openai"', "base_url = " + toml(v1),
        'api_key_env = "MIWU_API_KEY"', "default = " + toml(model), "models = " + JSON.stringify(ids),
        'reasoning_protocol = "openai"', "no_proxy = true"
      ].join("\n"));
    case "cc-haha":
      return single({ ...anthropic, CLAUDE_CONFIG_DIR: home }, "cc-haha/providers.json", {
        schemaVersion: 11, activeId: "miwu", providerOrder: ["miwu"],
        providers: [{ id: "miwu", name: "miwu", baseUrl: root, apiKey: token, apiFormat: "anthropic", runtimeKind: "anthropic_compatible",
          models: { main: model, haiku: model, sonnet: model, opus: model } }]
      });
    case "gemini":
      return single({ GEMINI_CLI_HOME: home, GOOGLE_GEMINI_BASE_URL: root, GEMINI_API_KEY: token, GEMINI_MODEL: model },
        ".gemini/settings.json", { security: { auth: { selectedType: "gemini-api-key" } }, model: { name: model } });
    case "qwen":
      return single({ QWEN_HOME: home, ...openai }, "settings.json", {
        security: { auth: { selectedType: "openai" } },
        providers: { miwu: { ...common, model, models: ids.map(id => ({ id, displayName: id })) } },
        // The OpenAI adapter forwards this string verbatim, including any prefix.
        model: { name: model }
      });
    case "copilot":
      return { env: { COPILOT_HOME: home, COPILOT_PROVIDERS_CONFIG: dir("providers.json") }, files: {
        "settings.json": { model: selected },
        "providers.json": { providers: [{ ...common, name: "miwu", type: "openai" }], models: models.map(m => ({ ...m, provider: "miwu" })) }
      } };
    case "cline": {
      const provider = "openai-compatible";
      const settings = { ...common, provider, model, headers: { "User-Agent": "cline" } };
      return { env: { CLINE_DIR: home, CLINE_DATA_DIR: dir("data") }, files: {
        "data/settings/providers.json": { version: 1, lastUsedProvider: provider, modes: {},
          // Cline ignores entries without an ISO updatedAt. A generated profile
          // has no user edit time, so keep this stable across repeated applies.
          providers: { [provider]: { settings, tokenSource: "manual", updatedAt: new Date(0).toISOString() } } },
        "data/settings/models.json": { [provider]: { provider: { name: "miwu", baseUrl: v1, defaultModelId: model },
          models: Object.fromEntries(ids.map(id => [id, { id, name: id }])) } }
      } };
    }
    case "droid":
      return single({ FACTORY_HOME_OVERRIDE: home }, ".factory/settings.json", {
        customModels: ids.map(id => ({ ...common, id: "custom:miwu/" + id, model: id, displayName: id, provider: "generic-chat-completion-api" })),
        sessionDefaultSettings: { model: "custom:" + selected }
      });
    case "openclaw":
      return single({ OPENCLAW_STATE_DIR: home, OPENCLAW_CONFIG_PATH: dir("openclaw.json") }, "openclaw.json", {
        models: { mode: "merge", providers: pi.providers }, agents: { defaults: { model: { primary: selected } } }
      });
    case "hermes":
      return single({ HERMES_HOME: home }, "config.yaml", {
        model: { provider: "miwu", default: model },
        providers: { miwu: { name: "miwu", base_url: v1, api_key: token, api_mode: "chat_completions", models: ids } }
      });
    case "goose":
      return { env: { GOOSE_PROVIDER: "openai", GOOSE_MODEL: model, OPENAI_HOST: root, ...openai } };
    case "crush": {
      const pick = { provider: "miwu", model };
      return single({ XDG_CONFIG_HOME: home, CRUSH_GLOBAL_CONFIG: dir("crush") }, "crush/crush.json", {
        // Crush maps "openai" to Responses. Use the Chat Completions adapter
        // so an in-stream quota code reaches the account scheduler intact.
        providers: { miwu: { type: "openai-compat", name: "miwu", base_url: v1, api_key: token, models } },
        models: { large: pick, small: pick }
      });
    }
    case "vibe":
      return single({ VIBE_HOME: home }, "config.toml", [
        'active_model = ' + toml(selected), '[[providers]]', 'name = "miwu"', 'api_base = ' + toml(v1),
        'api_style = "openai"', 'backend = "generic"', 'extra_headers = { Authorization = ' + toml("Bearer " + token) + ' }',
        ...ids.flatMap(id => ['[[models]]', 'provider = "miwu"', 'name = ' + toml(id), 'alias = ' + toml("miwu/" + id)])
      ].join("\n"));
    case "mimocode":
    case "deveco": {
      const env: Record<string, string> = agent === "mimocode" ? { MIMOCODE_HOME: home } : { DEVECO_CONFIG_DIR: dir("deveco"), XDG_CONFIG_HOME: home };
      const file = agent === "mimocode" ? "config/mimocode.json" : "deveco/deveco.json";
      return single(env, file, setupFiles("openchamber", connection)["opencode.json"]);
    }
    case "stepcode":
      return { env: { STEP_CODING_AGENT_DIR: dir("agent"), STEPCODE_CONFIG_DIR: home }, files: {
        "models.json": pi, "config.toml": 'defaultProvider = "miwu"\ndefaultModel = ' + toml(model)
      } };
    case "mothx":
      return single({ MOTHX_DIR: home }, "settings.json", {
        ...defaults, providers: { miwu: { ...common, api: "openai-chat", thinkingFormat: "openai", models } }
      });
    case "penguin":
      return single({ PENGUIN_HOME: home, PENGUIN_PROJECT_ID: "default_project" }, "default_project/.project_config.toml", [
        'default_model = { provider = "miwu", model_id = ' + toml(model) + ' }',
        '[providers.miwu]', 'base_url = ' + toml(v1), 'client_type = "openai-responses"', 'api_key = ' + toml(token),
        ...ids.flatMap(id => ['[[models]]', 'provider = "miwu"', 'model_id = ' + toml(id), 'display_name = ' + toml(id)])
      ].join("\n"));
    case "omp":
      return { env: { PI_CODING_AGENT_DIR: home }, files: { "models.yml": pi, "config.yml": { modelRoles: { default: selected } } } };
    case "omo":
    case "prime-agent":
    case "mu":
    case "feynman": {
      const variable = { omo: "OMO_CODING_AGENT_DIR", "prime-agent": "PRIME_AGENT_CODING_AGENT_DIR", mu: "MU_AGENT_DIR", feynman: "FEYNMAN_HOME" }[agent];
      const prefix = agent === "feynman" ? ".feynman/agent/" : "";
      return { env: { [variable]: home, PI_CODING_AGENT_DIR: dir(prefix) }, files: {
        [prefix + "models.json"]: pi, [prefix + "settings.json"]: defaults
      } };
    }
    case "qoder":
    case "qoder-cn":
      return single({ [agent === "qoder" ? "QODER_CONFIG_DIR" : "QODERCN_CONFIG_DIR"]: home }, "settings.json", {
        providers: { miwu: { ...common, displayName: "miwu", protocol: "openai", model,
          models: ids.map(id => ({ model: id, displayName: id, capabilities: { tools: true } })) } },
        model: { name: selected }
      });
    case "kigi":
      return { env: { KIGI_SHARE_DIR: home }, files: setupFiles("grok-app", connection) };
    case "miniq":
      return single({ MINIQ_DATA_DIR: home }, "settings.json", { provider: { ...common, model, apiProtocol: "chat_completions" } });
    case "paimon":
      return single({ PAIMON_CONFIG_HOME: home }, "config.json", { model: "litellm:" + model, providers: { litellm: { api_base: v1, api_key: token } } });
    case "nanobot":
      return { env: {}, args: ["--config", dir("config.json")], files: { "config.json": {
        providers: { miwu: { apiBase: v1, apiKey: token } }, agents: { defaults: { provider: "miwu", model: selected } }
      } } };
    case "codebuddy":
      return { env: { WORKBUDDY_CONFIG_DIR: home, CODEBUDDY_CONFIG_DIR: home }, files: {
        ...setupFiles("workbuddy-ai", connection), "settings.json": { model }
      } };
    case "jcode":
      return single({ JCODE_HOME: home }, "config.toml", [
        '[provider]', 'default_provider = "miwu"', 'default_model = ' + toml(model),
        '[providers.miwu]', 'type = "openai-compatible"', 'base_url = ' + toml(v1), 'api_key = ' + toml(token),
        ...ids.flatMap(id => ['[[providers.miwu.models]]', 'id = ' + toml(id)])
      ].join("\n"));
    case "bub":
      return single({ BUB_HOME: home }, "config.yml", { model: "miwu:" + model, providers: { miwu: { type: "openai", api_base: v1, api_key: token } } });
    case "minimax-code":
      return single({ MINIMAX_DATA_DIR: home }, "config.yaml", {
        defaultModel: "custom_provider:" + selected, custom_provider: { miwu: {
          name: "miwu", kind: "custom", enabled: true, api: "anthropic-messages",
          options: { apiKey: token, baseURL: root, authMode: "api-key" }, models: Object.fromEntries(ids.map(id => [id, { name: id }]))
        } }
      });
    case "snow":
      return single({ SNOW_CONFIG_DIR: home }, "config.json", {
        snowcfg: { ...common, baseUrlMode: "base", requestMethod: "chat", advancedModel: model, basicModel: model }
      });
    case "morph":
      return single({ MISTER_MORPH_CONFIG: dir("config.yaml") }, "config.yaml", {
        llm: { inference_provider: "openai_response_compatible", endpoint: v1, api_key: token, model }
      });
    default: throw new Error("Missing client settings for " + agent);
  }
}

export function catalogLaunchPlan(configDir: string, profile: ProfileConfig, args: string[], config?: AppConfig): ProfileLaunchPlan {
  const client = catalogClient(profile.agent);
  if (!client) throw new Error("Unknown catalog agent.");
  if (!config) throw new Error(client.name + " requires a gateway configuration.");
  if (isManagedAgent(profile.agent)) {
    const conn = catalogConnection(config, profile, config.APIKEY);
    const command = managedExecutable(profile.agent, profile);
    const env: Record<string, string> = { ...profile.env, MIWU_PROFILE_SURFACE: client.surface };
    delete env[catalogBinaryKey(profile.agent)];
    if (profile.agent === "cursor-local") Object.assign(env, cursorEnvironment(conn, clientPaths()));
    if (profile.scope === "miwu" && supportsPrivateEditorData(profile.agent)) {
      const home = catalogProfileDir(configDir, profile);
      if (profile.agent === "cursor-local") env.CURSOR_PRIVATE_INFERENCE_CONFIG = path.join(home, "private-inference.toml");
      return { command, profile, surface: client.surface, args: ["--user-data-dir", home, ...args], env };
    }
    if (profile.scope === "miwu") {
      if (profile.agent === "pi-roam" && args.some(arg => /^--(dir|pi)(=|$)/.test(arg))) {
        throw new Error("The Pi Roam directory is managed by miwu.");
      }
      const isolated = privateClientLaunch(profile.agent, catalogProfileDir(configDir, profile));
      if (profile.agent === "zed") isolated.env.MIWU_API_KEY = conn.apiKey;
      return { command, profile, surface: client.surface, cwd: isolated.cwd,
        args: [...isolated.args, ...(client.launchArgs ?? []), ...args], env: { ...env, ...isolated.env } };
    }
    return { command, profile, surface: client.surface, args: [...(client.launchArgs ?? []), ...args], env };
  }
  if (!client.command) throw new Error("Open this profile through the desktop app.");
  const settings = catalogSettings(configDir, config, profile, config.APIKEY);
  const binary = catalogBinaryKey(profile.agent);
  const command = profile.env?.[binary]?.trim() || process.env[binary]?.trim() ||
    (profile.agent === "claude-science" && scienceExecutable()) || client.command;
  if (profile.scope === "global" && (hasGlobalCatalogHome(profile.agent) || profile.agent === "dim")) {
    const env = { ...profile.env, MIWU_PROFILE_SURFACE: "cli" };
    return { command, args, profile, surface: "cli", env };
  }
  return { command, args: [...(settings.args ?? []), ...args], profile, surface: "cli", bridge: settings.bridge,
    env: { ...profile.env, ...settings.env, MIWU_PROFILE_SURFACE: "cli" } };
}
