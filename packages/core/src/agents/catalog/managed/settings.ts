import { existsSync, readFileSync } from "node:fs";
import { join, isAbsolute as pathIsAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
import type { ManagedAgent } from "../../../contracts/agent-catalog";
import { editorProvider, setupFiles, type ClientConnection } from "../../../contracts/agent-setup";
import { ClientFiles, list, readJson, record, subdirectories, upsert, type Dict } from "./files";
import type { Paths } from "./paths";

// Marketplace Copilot Chat on VSCodium predates Custom Endpoint and
// strips Authorization. Prefer the actual extension manifest over the IDE name.
function legacyChatProvider(agent: string, p: Paths) {
  const dir = p.h(agent === "vscodium" ? ".vscode-oss" : agent === "vscode-insiders" ? ".vscode-insiders" : ".vscode", "extensions");
  const versions = subdirectories(dir).filter(name => /^github\.copilot-chat-\d/i.test(name))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  for (const version of versions) {
    const manifest = record(readJson(join(dir, version, "package.json")));
    const providers = list(record(manifest.contributes).languageModelChatProviders).map(row => record(row).vendor);
    if (providers.includes("customendpoint")) return false;
    if (providers.includes("customoai")) return true;
  }
  return agent === "vscodium";
}

// JSONC edits target the native field rather than replacing the whole
// document. Arrays are keyed by the provider's actual identity in each app.
export function configureFiles(agent: ManagedAgent, c: ClientConnection, files: ClientFiles, p: Paths) {
  const { h, app, from, config, data, pointer, local, win, mac } = p;
  const { root, model, ids, apiKey } = c;
  const selected = "miwu/" + model;
  const models = ids.map(id => ({ id, name: id }));
  const file = (name: string) => record(setupFiles(agent, c)[name]);
  const set = (target: string, keys: string[], value: unknown) => files.json(target, () => [[keys, value]]);
  const provider = (target: string, filename: string) => {
    set(target, ["providers", "miwu"], record(file(filename).providers).miwu);
  };
  const mergeArray = (target: string, name: string, values: unknown[], id = "id") =>
    files.json(target, current => [[[name], upsert(record(current)[name], values, row => row[id] === "miwu")]]);
  const firstDir = (...dirs: string[]) => dirs.find(dir => existsSync(dir)) ?? dirs[0];

  let awaitingApproval = false;
  switch (agent) {
    case "vscode":
    case "vscode-insiders":
    case "vscodium":
    case "zoo-code": {
      const dir = app(agent === "vscode-insiders" ? "Code - Insiders" : agent === "vscodium" ? "VSCodium" : "Code", "User");
      const profiles = [dir, ...subdirectories(join(dir, "profiles")).map(name => join(dir, "profiles", name))];
      const group = agent === "zoo-code" ? undefined : editorProvider(c, legacyChatProvider(agent, p));
      for (const user of profiles) {
        if (agent === "zoo-code") {
          const target = join(user, "globalStorage", "zoocodeorganization.zoo-code", "settings", "miwu-import.json");
          files.fields(target, file("miwu-import.json"));
          set(join(user, "settings.json"), ["zoo-code.autoImportSettingsPath"], target);
        } else {
          files.json(join(user, "chatLanguageModels.json"), current => [[[],
            upsert(current, [group], row => row.name === "miwu" && (row.vendor === "customendpoint" || row.vendor === "customoai"))
          ]], []);
        }
      }
      return;
    }
    case "zed": {
      const settings = join(win ? app("Zed") : join(config, "zed"), "settings.json");
      const cfg = file("settings.json");
      set(settings, ["language_models", "openai_compatible", "miwu"], record(record(cfg.language_models).openai_compatible).miwu);
      set(settings, ["agent", "default_model"], record(cfg.agent).default_model);
      return;
    }
    case "copilot-jetbrains":
      files.fields(join(from("XDG_CONFIG_HOME", win ? local : config), "github-copilot", "byok.json"), file("byok.json"));
      return;
    case "air":
    case "air-ide": {
      const path = agent === "air" ? app("JetBrains", "Air") : h(".jetbrains");
      const opencode = join(path, "miwu-opencode.json");
      files.fields(opencode, file("miwu-opencode.json"));
      set(join(path, "acp.json"), ["agent_servers", "miwu"], {
        command: "opencode", args: ["acp"], env: { OPENCODE_CONFIG: opencode }
      });
      return;
    }
    case "openchamber":
    case "kirocrew": {
      const dir = from("OPENCODE_CONFIG_DIR", join(config, "opencode"));
      const target = from("OPENCODE_CONFIG", join(dir, existsSync(join(dir, "opencode.jsonc")) ? "opencode.jsonc" : "opencode.json"));
      // Two frontends can share the same OpenCode install.
      const id = "miwu-" + agent;
      const pick = id + "/" + model;
      set(target, ["provider", id], record(file("opencode.json").provider).miwu);
      if (agent === "kirocrew") {
        set(target, ["model"], pick);
        const home = from("KIROCREW_HOME", h(".kiro", "crew"));
        const configFile = join(home, existsSync(join(home, "config.local.json")) ? "config.local.json" : "config.json");
        set(configFile, ["agent", "acp_backend"], "opencode");
        set(configFile, ["agent", "member_acp_backend"], "opencode");
      } else {
        const chamber = from("OPENCHAMBER_DATA_DIR", h(".config", "openchamber"));
        const preferences = join(chamber, "preferences.json");
        const prev = record(record(record(readJson(preferences)).fields).defaultModel);
        set(preferences, ["version"], 1);
        set(preferences, ["fields", "defaultModel"], prev.value === pick ? prev : { value: pick, updatedAt: Date.now() });
        set(join(chamber, "settings.json"), ["defaultModel"], pick);
      }
      return;
    }
    case "aside": {
      const id = String(record(readJson(h(".aside", "accounts.json"))).currentAccountId ?? 0);
      if (!/^\d+$/.test(id)) throw new Error("Invalid Aside account ID.");
      const dir = h(".aside", "u", id);
      provider(join(dir, "models.json"), "models.json");
      set(join(dir, "settings.json"), ["defaultModel"], selected);
      return;
    }
    case "dsh":
    case "dsh-desktop":
    case "ds-bot": {
      const dir = agent === "ds-bot"
        ? from("DS_BOT_HOME", pointer(join(from("DS_BOT_SHELL_DATA", app("DS Bot")), "locations.json"), "dataDir", h(".ds-bot")))
        : agent === "dsh-desktop" ? app("dsh-desktop", "harness") : from("DSH_HOME", h(".dsh"));
      const profiles = join(dir, "profiles");
      const names = agent === "dsh" ? subdirectories(profiles) : [agent === "ds-bot" ? "ds-bot" : "desktop"];
      const targets = !names.length && existsSync(join(dir, "config.yaml")) ? [join(dir, "config.yaml")]
        : (names.length ? names : ["web"]).map(name => join(profiles, name, "cordis.patch.yml"));
      const apiKeyEnv = "MIWU_GATEWAY_KEY";
      files.env(join(dir, ".env"), apiKeyEnv, apiKey);
      files.yaml(join(dir, ".credentials.yaml"), "{}", current => {
        if ((record(current).version ?? 1) !== 1) throw new Error("Unsupported DeepSeek credential store version.");
        return [[["version"], 1], [["refs", apiKeyEnv], apiKey]];
      });
      for (const target of targets) {
        files.yaml(target, "[]", current => {
          const rows = list(current);
          const index = (id: string) => rows.findLastIndex(row => record(row).id === id);
          const llm = index("llm-pi-ai"), start = index("agent-default-model");
          const route = { displayName: "miwu", apiKeyEnv, api: "openai-completions", baseURL: root + "/v1", models };
          const choice = { ...record(record(rows[start]).config), provider: "miwu", model };
          return [
            llm < 0 ? [[rows.length], { id: "llm-pi-ai", config: { providers: { miwu: route } } }]
              : [[llm, "config", "providers", "miwu"], route],
            start < 0 ? [[rows.length + Number(llm < 0)], { id: "agent-default-model", config: choice }]
              : [[start, "config"], choice]
          ];
        });
      }
      return;
    }
    case "commandcode":
      set(h(".commandcode", "providers.json"), ["provider", "miwu"], record(file("providers.json").provider).miwu);
      files.fields(h(".commandcode", "settings.json"), file("settings.json"));
      return;
    case "oi": {
      const target = join(config, "oi", "config.json");
      provider(target, "config.json");
      set(target, ["model"], selected);
      return;
    }
    case "empryo":
      mergeArray(h(".empryo", "config.json"), "providers", list(file("config.json").providers));
      set(h(".empryo", "config.json"), ["defaultModel"], selected);
      return;
    case "astrbot": {
      const target = join(from("ASTRBOT_ROOT", firstDir(h(".astrbot"), h("AstrBot"), h("astrbot"))), "data", "cmd_config.json");
      const cfg = file("cmd_config.json");
      mergeArray(target, "provider_sources", list(cfg.provider_sources));
      mergeArray(target, "provider", list(cfg.provider), "provider_source_id");
      set(target, ["provider_settings", "default_provider_id"], selected);
      return;
    }
    case "qwenpaw": {
      const work = from("QWENPAW_WORKING_DIR", firstDir(h(".qwenpaw"), h(".copaw")));
      const env = join(work, ".env");
      const override = existsSync(env) && readFileSync(env, "utf8").match(/^QWENPAW_SECRET_DIR=["']?([^"'\r\n]+)/m)?.[1];
      const secret = from("QWENPAW_SECRET_DIR", override && pathIsAbsolute(override) ? override : work + ".secret");
      files.fields(join(secret, "providers", "custom", "miwu.json"), file("miwu.json"));
      const agents = record(record(record(readJson(join(work, "config.json"))).agents).profiles);
      for (const [id, entry] of Object.entries({ default: {}, ...agents })) {
        if (record(entry).enabled === false || !/^[\w.-]+$/.test(id) || id === "..") continue;
        const workspace = record(entry).workspace_dir;
        const path = typeof workspace === "string" && pathIsAbsolute(workspace) ? workspace : join(work, "workspaces", id);
        files.fields(join(path, "agent.json"), file("agent.json"));
      }
      return;
    }
    case "grok-app": {
      const dir = from("GROK_APP_HOME", firstDir(...(mac ? [app("com.grokapp.grok-app"), h(".grok-app")] :
        win ? [app("grokapp", "grok-app", "data"), app("grokapp", "grok-app"), app("grok-app")] : [join(data, "grok-app"), h(".grok-app")])));
      files.toml(join(dir, "agent-home", "config.toml"), doc => {
        doc.model = { ...record(doc.model), miwu: { model, base_url: root + "/v1", name: "miwu", api_key: apiKey,
          api_backend: "chat_completions", app_provider_mode: "generic", app_models: JSON.stringify(models), app_efforts: "[]" } };
        // Grok App discards its sign-in when another process forces this
        // channel active. Let the app perform the switch on its Use action.
        awaitingApproval = record(doc.models).default !== "miwu";
      });
      return awaitingApproval;
    }
    case "workbuddy-ai":
      files.json(h(".workbuddy-ai", "models.json"), current => {
        const array = Array.isArray(current);
        return [[array ? [] : ["models"], upsert(array ? current : record(current).models, list(file("models.json").models), row => row.vendor === "miwu")]];
      }, []);
      return;
    case "pencil":
      provider(h(".pencil", "models.json"), "models.json");
      return;
    case "pi-roam": {
      const base = join(win || mac ? h(".config") : config, "pi", "server");
      const installed = mac ? app("Pi", "pis") : win ? join(local, "Pi", "pis") : join(data, "pi", "pis");
      const names = new Set([...subdirectories(base), ...subdirectories(installed)]);
      if (!names.size) throw new Error("Start a Pi Roam instance first.");
      for (const name of names) provider(join(base, name, "models.json"), "models.json");
      return;
    }
    case "paseo": {
      // The provider environment belongs to Paseo. Keep Orca and the
      // separately managed Claude Code profile out of this credential scope.
      const dir = from("PASEO_HOME", h(".paseo"));
      const settings = join(dir, "config.json");
      const env = record(file("settings.json").env);
      const home = join(dir, "miwu-claude");
      files.fields(join(home, "settings.json"), { env, model });
      files.json(settings, current => {
        const claude = record(record(record(record(current).agents).providers).claude);
        return [
          [["agents", "providers", "claude", "env"], { ...record(claude.env), ...env, CLAUDE_CONFIG_DIR: home }],
          [["agents", "providers", "claude", "additionalModels"], upsert(claude.additionalModels,
            ids.map(id => ({ id, label: id, description: "via miwu", isDefault: id === model })), row => row.description === "via miwu")]
        ];
      });
      return;
    }
    case "orca": {
      const dir = app("Orca", "claude-profiles");
      const profiles = subdirectories(dir);
      const targets = profiles.length ? profiles.map(name => join(dir, name)) : [from("CLAUDE_CONFIG_DIR", h(".claude"))];
      const env = record(file("settings.json").env);
      for (const target of targets) {
        const settings = join(target, "settings.json");
        files.json(settings, () => Object.entries(env).map(([k, v]) => [["env", k], v]));
        set(settings, ["model"], model);
      }
      return;
    }
    case "openpencil":
    case "openbot": {
      const name = agent === "openpencil" ? "settings.json" : "openbot-custom-providers-v1.json";
      const target = app(agent === "openpencil" ? "openpencil" : "OpenBot", name);
      const key = agent === "openpencil" ? "builtin_agents" : "providers";
      if ((record(readJson(target)).version ?? 1) !== 1) throw new Error("Unsupported client settings version.");
      set(target, ["version"], 1);
      if (agent === "openbot") {
        const entries = list(file(name)[key]).map(record);
        const old = list(record(readJson(target))[key]).map(record).find(row => row.id === "miwu");
        if (old?.secret) entries[0].secret = old.secret;
        if (entries.some(entry => list(entry.models).map(record).some(m => !/^[a-zA-Z0-9._:/[\],=-]{1,155}$/.test(String(m.id))))) {
          throw new Error("Unsupported OpenBot model ID.");
        }
        mergeArray(target, key, entries);
      } else mergeArray(target, key, list(file(name)[key]));
      return;
    }
    case "craft-agents": {
      const target = join(from("CRAFT_CONFIG_DIR", h(".craft-agent")), "config.json");
      const old = list(record(readJson(target)).llmConnections).map(record).find(row => row.slug === "miwu");
      mergeArray(target, "llmConnections", list(file("config.json").llmConnections).map(item =>
        ({ ...record(item), createdAt: old?.createdAt ?? Date.now() })), "slug");
      set(target, ["defaultLlmConnection"], "miwu");
      return;
    }
    case "obsidian": {
      const dir = firstDir(app("obsidian"), h(".var", "app", "md.obsidian.Obsidian", "config", "obsidian"));
      for (const item of Object.values(record(record(readJson(join(dir, "obsidian.json"))).vaults))) {
        const vault = record(item).path;
        if (typeof vault !== "string" || !pathIsAbsolute(vault)) continue;
        const dir = join(vault, ".obsidian", "plugins", "copilot");
        if (!existsSync(dir)) continue;
        writeObsidian(files, join(dir, "data.json"), c);
      }
      if (!files.paths.length) throw new Error("No Obsidian vault with Copilot 4 was found.");
      return;
    }
    case "tuanjie-cowork": {
      const path = h(".codely", "settings.json");
      const cfg = file("settings.json");
      mergeArray(path, "customModelProviders", list(cfg.customModelProviders));
      mergeArray(path, "customModels", list(cfg.customModels), "providerId");
      return;
    }
    case "liveagent": {
      const dir = from("LIVEAGENT_HOME", from("K_BRAIN_HOME", pointer(h(".liveagent", "data-dir.json"), "path", h(".liveagent"))));
      const path = join(dir, "config.json");
      provider(path, "config.json");
      files.fields(path, { defaultProvider: "miwu", defaultModel: model });
      return;
    }
    case "raycast":
      files.yaml(h(".config", "raycast", "ai", "providers.yaml"), "{}", current =>
        [[["providers"], upsert(record(current).providers, list(file("providers.yaml").providers), row => row.id === "miwu")]]);
      return;
    case "juggler": {
      const dir = from("JUGGLER_CONFIG_DIR", mac || win ? h(".juggler") : join(config, "juggler"));
      const target = join(dir, "accounts.json");
      set(target, ["version"], 1);
      set(target, ["accounts", "custom-miwu"], record(file("accounts.json").accounts)["custom-miwu"]);
      files.fields(join(dir, "credentials.json"), file("credentials.json"));
      return;
    }
    case "nextai-translator":
      files.fields(join(firstDir(app("xyz.yetone.apps.nextai-translator"), app("xyz.yetone.apps.openai-translator")), "config.json"), file("config.json"));
      return;
    case "deeptutor": {
      const target = join(win ? local : app(), "Open DeepTutor", "workspace", "data", "user", "settings", "model_catalog.json");
      const llm = record(record(file("model_catalog.json").services).llm);
      files.json(target, current => [
        [["services", "llm", "active_profile_id"], llm.active_profile_id],
        [["services", "llm", "profiles"], upsert(record(record(record(current).services).llm).profiles, list(llm.profiles), e => e.id === "llm-profile-miwu")]
      ]);
      return;
    }
    case "t3code":
      set(join(from("T3CODE_HOME", h(".t3")), "userdata", "settings.json"), ["providerInstances", "miwu"], record(file("settings.json").providerInstances).miwu);
      return;
    case "openmausbot": {
      const dir = from("OMB_DATA_DIR", h(".openmausbot"));
      const instance = record(record(file("config.json").instances).miwu);
      record(instance.config).configDir = join(dir, "providers", "miwu");
      set(join(dir, "config.json"), ["instances", "miwu"], instance);
      return;
    }
    case "open-code-review": {
      const path = h(".opencodereview", "config.json");
      const cfg = file("config.json");
      set(path, ["custom_providers", "miwu"], record(cfg.custom_providers).miwu);
      files.fields(path, { model, provider: "miwu" });
      return;
    }
    default: throw new Error("Unknown native client settings.");
  }
}

function writeObsidian(files: ClientFiles, target: string, { ids, root }: ClientConnection) {
  const prev = record(readJson(target));
  if (!(Number(prev.settingsVersion) >= 4)) throw new Error("Copilot 4 or later is required.");
  const old = record(record(prev.providers).miwu);
  const owned = list(prev.configuredModels).map(record).filter(m => m.providerId === "miwu");
  const now = Date.now();
  const models = ids.map(id => {
    const previous = owned.find(m => record(m.info).id === id);
    return { configuredModelId: previous?.configuredModelId ?? randomUUID(), providerId: "miwu",
      configuredAt: previous?.configuredAt ?? now, info: { id, displayName: id, modalities: { input: ["text"], output: ["text"] } } };
  });
  const enabled = list(record(record(prev.backends).chat).enabledModels).filter(id => !owned.some(m => m.configuredModelId === id));
  const provider: Dict = { providerId: "miwu", providerType: "openai-compatible", displayName: "miwu", baseUrl: root + "/v1",
    requiresApiKey: false, apiKeyKeychainId: null, enableCors: false, origin: { kind: "byok" }, addedAt: old.addedAt ?? now };
  files.json(target, () => [
    [["providers", "miwu"], provider],
    [["configuredModels"], upsert(prev.configuredModels, models, row => row.providerId === "miwu")],
    [["backends", "chat", "enabledModels"], [...enabled, ...models.map(m => m.configuredModelId)]],
    [["defaultModelKey"], models[0].configuredModelId]
  ]);
}
