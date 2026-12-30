import { catalogScope, profileScopeSupport, catalogClient, isCatalogAgent } from "@miwu/core/contracts/agent-catalog";
import { managedClientFiles } from "@miwu/core/agents/catalog/managed/index";
import { catalogProfileDir } from "@miwu/core/agents/catalog/profile-config";
import { CONFIGDIR } from "@miwu/core/config/constants";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { confirmed, checkRevision, data, edits, lookup, parse, persist, type Options } from "./edits";
import { batchActions, batchCommand } from "./batch-command";
import { commands } from "./command-spec";
import { doctor, logsCommand, waitCommand } from "./diagnostics";
import { gatewayRequest } from "./gateway-request";
import { watchFinished } from "./plugin-watch";
import { resourceCommand } from "./resource-command";
import { panelCommand } from "./panel-command";
import { balanceCommand } from "./balance-command";
import {
  availableGatewayModelIds, enforceSingleEnabledGlobalProfilePerAgent, parseProfileAgent, PROFILE_AGENT_LABELS,
  type AppConfig, type GatewayProviderConfig, type GatewayProviderProtocol, type LocalAgentProviderImportResult, type ProfileConfig,
  type ProviderDeepLinkPayload, type ProviderManifestFetchResult
} from "@miwu/core/contracts/app";
import { isManagementMethod, managementActions } from "@miwu/core/contracts/management";
import { profileOpenSurfaces, resolveProfileOpenSurface } from "@miwu/core/profiles/launch-core";
import { ModelRegistry } from "@miwu/core/routing/model-registry";
import { providerRemovalPlan, renameProviderReferences, resolveProviderModelSelector, rewriteModelTargets } from "@miwu/core/routing/provider-references";
import { applyRegistryDefaultsToProvider } from "@miwu/core/providers/capability-registry";
import { providerProtocolBase, rebaseProviderCapabilities } from "@miwu/core/providers/endpoints";
import { providerPresets } from "@miwu/core/providers/presets/index";
import { isLocalAgentLogin, isLocalAgentProviderPluginKey, materializeProviderPluginTemplates, mergeProviderPlugins, providerNameSlug } from "@miwu/core/providers/plugin-templates";
import { prepareProvider, protocols } from "./provider-command";
import { describeMethod } from "./help";
import { describeInput, isObject, mergePatch, readJson, readObject, redact, safeKey, validateInput } from "./inputs";
import { invoke, loadSettings, owner, saveKeys } from "./management-client";

const profiles = ["--name", "--model", "--enabled", "--scope", "--surface", "--data"];
const modelFields = ["--display-name", "--description", "--data"];

function checkProfileModels(config: AppConfig, profile: ProfileConfig) {
  const registry = new ModelRegistry(config);
  for (const model of [profile.model, profile.sonnetModel, profile.opusModel, profile.haikuModel, profile.fableModel,
    profile.smallFastModel, ...(profile.availableModels ?? [])]) {
    if (model && !registry.isConfigured(model)) throw new Error("Unknown or ambiguous model. Select a provider/model from model list.");
  }
}

function checkProvider(provider: GatewayProviderConfig) {
  validateInput(provider, "GatewayProviderConfig");
  if (!provider.name.trim() || provider.models.some(id => !id.trim()) || new Set(provider.models).size !== provider.models.length) {
    throw new Error("Use a nonempty provider name and unique nonempty model IDs.");
  }
  const url = provider.api_base_url ?? provider.baseUrl ?? provider.baseurl;
  if (url) {
    if (!URL.canParse(url) || !/^https?:\/\//i.test(url)) throw new Error("Expected an HTTP(S) provider URL.");
    const parsed = new URL(url);
    if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("Remove credentials, query and fragment from the provider URL.");
  }
}

function checkReferences(before: AppConfig, after: AppConfig) {
  const original = new ModelRegistry(before);
  const next = new ModelRegistry(after);
  for (const p of after.profile.profiles) {
    if (!p.enabled) continue;
    const selectors = [p.model, p.haikuModel, p.sonnetModel, p.opusModel, p.fableModel, p.smallFastModel, ...(p.availableModels ?? [])];
    if (selectors.some(id => id && original.isConfigured(id) && !next.isConfigured(id))) {
      throw new Error("Model still used by profile " + p.id + ". Reassign or disable it first.");
    }
  }
}

async function providerCommand(action: string, args: string[]) {
  if (action === "oauth") {
    const { values: [name], options } = parse(args, 1, 1, ["--confirm", "--name", "--model"]);
    if (name !== "openrouter") throw new Error("OAuth is available for openrouter.");
    confirmed(options);
    const login = await invoke("connectProviderOAuth", [{ provider: name }]) as import("@miwu/core/providers/openrouter-oauth").ProviderOAuthConnectResult;
    const { config } = await prepareProvider([login.presetId, "--key", login.apiKey, "--url", login.baseUrl,
      "--name", options.get("--name") ?? login.name, ...(options.has("--model") ? ["--model", options.get("--model")!] : [])]);
    return persist(config, options, saved => saved.Providers.at(-1));
  }
  if (action === "add" || action === "import-curl") {
    const options: Options = new Map();
    const input: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const flag = args[i];
      if (!edits.includes(flag)) { input.push(flag); continue; }
      const value = flag === "--dry-run" ? "true" : args[++i];
      if (!value || value.startsWith("--") || options.has(flag)) throw new Error("Missing or repeated " + flag + ".");
      options.set(flag, value);
    }
    const { config, provider, binding } = await prepareProvider(input, action === "import-curl");
    checkProvider(provider);
    return { ...await persist(config, options, saved => saved.Providers.at(-1)), ...(binding ? { binding } : {}) };
  }
  if (action === "presets" || action === "local" || action === "list") {
    parse(args, 0);
    if (action === "presets") return invoke("getProviderPresets");
    if (action === "local") return invoke("getLocalAgentProviderCandidates");
    return (await loadSettings()).Providers.map(p => ({
      id: p.id, name: p.name, enabled: p.enabled !== false, type: p.type,
      baseUrl: p.api_base_url ?? p.baseUrl ?? p.baseurl, models: p.models
    }));
  }
  const flags = ["import-local", "import"].includes(action) ? ["--name", ...edits] :
    action === "manifest" ? ["--name", "--confirm", ...edits] : action === "probe" ? ["--mode"] :
    action === "update" ? ["--data", ...edits] : ["remove", "disable"].includes(action) ? ["--replace", "--confirm", ...edits] :
    ["enable", "refresh"].includes(action) ? edits : [];
  const { values: [ref], options } = parse(args, 1, 1, flags);
  const config = await loadSettings();
  if (action === "import-local" || action === "import" || action === "manifest") {
    checkRevision(config, options);
    let payload: ProviderDeepLinkPayload;
    let providerPlugins: unknown[] = [];
    if (action === "manifest") {
      confirmed(options);
      payload = (await invoke("fetchProviderManifest", [{ url: ref }]) as ProviderManifestFetchResult).provider;
    } else if (action === "import-local") {
      const local = await invoke("importLocalAgentProvider", [{
        id: ref, providerNames: config.Providers.map(p => p.name)
      }]) as LocalAgentProviderImportResult;
      payload = local.provider;
      providerPlugins = local.providerPlugins;
    } else {
      const input = readObject(ref);
      payload = (input.provider ?? input) as ProviderDeepLinkPayload;
    }
    validateInput(payload, "ProviderDeepLinkPayload");
    const { baseUrl, apiKey, protocol = "openai_chat_completions", name, account, capabilities, models, modelMetadata, modelDescriptions, modelDisplayNames, icon } = payload;
    if (!URL.canParse(baseUrl)) throw new Error("Expected an HTTP(S) provider URL.");
    const displayName = options.get("--name") ?? name ?? new URL(baseUrl).hostname;
    const id = providerNameSlug(displayName).slice(0, 72);
    if (config.Providers.some(p => p.id === id)) throw new Error("Provider ID already exists. Choose a different name.");
    const provider = applyRegistryDefaultsToProvider({
      account, capabilities, models, modelMetadata, modelDescriptions, modelDisplayNames, icon,
      name: displayName, id, protocolDetectionMode: "manual", api_base_url: baseUrl, api_key: apiKey, type: protocol
    });
    if (config.Providers.some(p => p.name.toLowerCase() === provider.name.toLowerCase())) throw new Error("Provider already exists.");
    checkProvider(provider);
    config.Providers.push(provider);
    config.preferredProvider ||= provider.name;
    const plugins = materializeProviderPluginTemplates(providerPlugins, displayName, protocol, id);
    config.providerPlugins = mergeProviderPlugins(config.providerPlugins, plugins);
    return persist(config, options, saved => saved.Providers.at(-1));
  }
  const p = lookup(config.Providers, ref, "provider");
  if (action === "get") return p;
  const localLogin = isLocalAgentLogin(p.api_key || p.apiKey || p.apikey);
  const isLoginPlugin = (plugin: unknown) => localLogin && isObject(plugin) &&
    isLocalAgentProviderPluginKey(plugin.key) &&
    [p.name, p.id, p.id + "::" + p.type, p.name + "::" + p.type].includes(String(plugin.providerName ?? plugin.provider));
  if (action === "probe" || action === "refresh") {
    checkRevision(config, options);
    const credential = p.credentials?.find(item => item.enabled !== false);
    const probe = await invoke("probeProvider", [{
      baseUrl: p.api_base_url ?? p.baseUrl ?? p.baseurl,
      capabilities: p.capabilities,
      apiKey: p.api_key || p.apiKey || p.apikey || credential?.api_key || credential?.apiKey || credential?.apikey,
      models: p.models, extraBody: p.extraBody, extraHeaders: p.extraHeaders, providerPlugins: config.providerPlugins?.filter(isLoginPlugin),
      mode: options.get("--mode") ?? "models"
    }]) as import("@miwu/core/contracts/app").GatewayProviderProbeResult;
    if (action === "probe") return probe;
    const added = probe.models.filter(id => !p.models.includes(id));
    p.models = [...new Set([...p.models, ...added])];
    p.modelDisplayNames = { ...probe.modelDisplayNames, ...p.modelDisplayNames };
    p.modelMetadata = { ...probe.modelMetadata, ...p.modelMetadata };
    checkProvider(p);
    return persist(config, options, () => ({ added, models: p.models }));
  }
  if (action === "references" || action === "remove" || action === "disable") {
    const replacements = options.has("--replace") ? readObject(options.get("--replace")!) : {};
    const plan = providerRemovalPlan(config, config.Providers.indexOf(p),
      new Map(Object.entries(replacements).map(([from, to]) => [from, String(to)])), action === "disable");
    const targets = [...plan.targets].map(([model, count]) => ({ model, count, locations: [...plan.locations.get(model)!] }));
    if (action === "references") return { targets, choices: plan.choices };
    confirmed(options);
    if (!plan.next || Object.entries(replacements).some(([from, to]) => !plan.targets.has(from) || !plan.choices.includes(String(to)))) {
      throw new Error("Models still used. See provider references and supply --replace for every target.");
    }
    if (action === "remove") plan.next.providerPlugins = config.providerPlugins?.filter(plugin => !isLoginPlugin(plugin));
    return persist(plan.next, options, () => ({ [action === "remove" ? "removed" : "disabled"]: p.name, targets }));
  }
  if (action === "enable") {
    p.enabled = true;
    return persist(config, options, saved => lookup(saved.Providers, ref, "provider"));
  }
  const before = structuredClone(config);
  if (action === "update") {
    const patch = data(options);
    if ("id" in patch) throw new Error("Provider ID is read-only.");
    if (localLogin && ["type", "api_base_url", "baseUrl", "baseurl"].some(key => key in patch)) {
      throw new Error("Re-import a local login to change its name, protocol or URL.");
    }
    if (patch.type !== undefined && !protocols.some(type => type === patch.type)) throw new Error("Unsupported protocol. See provider --help.");
    for (const [primary, ...aliases] of [["api_base_url", "baseUrl", "baseurl"], ["api_key", "apiKey", "apikey"]]) {
      const supplied = [primary, ...aliases].filter(key => key in patch);
      if (supplied.length > 1) throw new Error("Specify " + primary + " only once.");
      if (!supplied.length) continue;
      patch[primary] = patch[supplied[0]];
      for (const alias of aliases) {
        delete patch[alias];
        delete p[alias as "apiKey" | "apikey" | "baseUrl" | "baseurl"];
      }
    }
    const oldName = p.name;
    const old = before.Providers[config.Providers.indexOf(p)];
    const oldUrl = old.api_base_url ?? old.baseUrl ?? old.baseurl;
    mergePatch(p, patch);
    checkProvider(p);
    if (config.Providers.some(other => other !== p && other.name.toLowerCase() === p.name.toLowerCase())) throw new Error("Duplicate provider name.");
    if (p.enabled === false && old.enabled !== false && providerRemovalPlan(before, before.Providers.indexOf(old)).targets.size) {
      throw new Error("Models still used. Use provider disable with --replace.");
    }
    if (!patch.capabilities && (patch.api_base_url || patch.type)) {
      if (patch.api_base_url) {
        p.capabilities = rebaseProviderCapabilities(providerPresets, p.capabilities, oldUrl ?? "", p.api_base_url!);
      }
      for (const cap of p.capabilities ?? []) {
        if (patch.type && cap.type === old.type) {
          const type = p.type as GatewayProviderProtocol;
          cap.type = type;
          cap.baseUrl = providerProtocolBase(providerPresets, { baseUrl: p.api_base_url || oldUrl || cap.baseUrl }, type);
          delete cap.endpoint;
          cap.source = "preset";
        }
      }
    }
    const renamed = renameProviderReferences(config, oldName, p.name);
    checkReferences(before, renamed);
    return persist(renamed, options, saved => lookup(saved.Providers, p.name, "provider"));
  }
  throw new Error("Unknown provider action.");
}

function modelDetail(provider: GatewayProviderConfig, model: string) {
  return {
    id: model, selector: provider.name + "/" + model,
    displayName: provider.modelDisplayNames?.[model], description: provider.modelDescriptions?.[model],
    metadata: provider.modelMetadata?.[model]
  };
}

async function modelCommand(action: string, args: string[]) {
  const flags = action === "remove" ? ["--confirm", "--replace", ...edits] : ["add", "update"].includes(action) ? [...modelFields, ...edits] : [];
  const { values: [ref, model], options } = action === "list" ? parse(args, 0, 1) : parse(args, 2, 2, flags);
  const config = await loadSettings();
  if (!ref) return availableGatewayModelIds(config);
  const p = lookup(config.Providers, ref, "provider");
  if (action === "list") return p.models.map(id => modelDetail(p, id));
  safeKey(model);
  if (action !== "add" && !p.models.includes(model)) throw new Error("Model not found in this provider.");
  if (action === "get") return modelDetail(p, model);
  if (action === "remove") {
    confirmed(options);
    const before = structuredClone(config);
    const replacement = options.get("--replace");
    if (replacement && (replacement === p.name + "/" + model || !availableGatewayModelIds(config).includes(replacement))) {
      throw new Error("Use a different selector from model list.");
    }
    rewriteModelTargets(config, (value, location) => {
      const match = resolveProviderModelSelector(value, before.Providers);
      if (match?.providerName !== p.name || match.model !== model) return value;
      if (!replacement) throw new Error("Model still used by " + location + ". Supply --replace <provider/model>.");
      return replacement;
    });
    p.models.splice(p.models.indexOf(model), 1);
    delete p.modelDisplayNames?.[model];
    delete p.modelDescriptions?.[model];
    delete p.modelMetadata?.[model];
    checkReferences(before, config);
    return persist(config, options, () => ({ removed: p.name + "/" + model }));
  }
  if (action === "add") {
    if (p.models.some(id => id.toLowerCase() === model.toLowerCase())) throw new Error("Model already exists.");
    p.models.push(model);
    Object.assign(p, applyRegistryDefaultsToProvider(p));
  } else if (action !== "update" || !modelFields.some(flag => options.has(flag))) throw new Error("Use model add or supply fields for model update.");
  if (options.has("--display-name")) (p.modelDisplayNames ??= {})[model] = options.get("--display-name")!;
  if (options.has("--description")) (p.modelDescriptions ??= {})[model] = options.get("--description")!;
  if (options.has("--data")) {
    const metadata = { ...p.modelMetadata?.[model] };
    mergePatch(metadata, data(options));
    validateInput(metadata, "ProviderModelMetadata");
    for (const limit of [metadata.contextWindow, metadata.maxContextWindow, metadata.maxOutputTokens]) {
      if (limit !== undefined && (!Number.isSafeInteger(limit) || limit <= 0)) throw new Error("Model token limits must be positive integers.");
    }
    (p.modelMetadata ??= {})[model] = metadata;
  }
  return persist(config, options, saved => modelDetail(lookup(saved.Providers, ref, "provider"), model));
}
async function agentCommand(action: string, args: string[]) {
  if (["types", "list", "status", "apply"].includes(action)) {
    const { options } = parse(args, 0, 0, action === "apply" ? ["--confirm"] : []);
    if (action === "types") return Object.entries(PROFILE_AGENT_LABELS).map(([agent, name]) => ({
      agent, name, ...(catalogClient(agent)?.mode === "managed" ? { managed: true, protocol: catalogClient(agent)?.protocol } : {}), surfaces: profileOpenSurfaces({ agent, surface: "auto" } as ProfileConfig)
    }));
    if (action === "status") return invoke("getProfileRuntimeStatus");
    if (action === "apply") return invoke("applyProfile", [], options.has("--confirm"));
    return (await loadSettings()).profile.profiles.map(({ id, name, agent, enabled, model, surface, scope }) =>
      ({ id, name, agent, enabled, model, surface, scope }));
  }
  const flags = ["add", "update"].includes(action) ? [...edits, ...profiles] : action === "remove" ? ["--confirm", ...edits] :
    ["stop", "recover", "command"].includes(action) ? ["--confirm"] : [];
  const { options, values: [ref, surface] } = parse(args, 1, ["open", "stop", "command"].includes(action) ? 2 : 1, flags);
  const config = await loadSettings();
  const items = config.profile.profiles;
  let profile: ProfileConfig;
  if (action === "add") {
    const agent = parseProfileAgent(ref);
    if (!agent) throw new Error("Unknown agent. See agent types.");
    if (!options.has("--name")) throw new Error("Provide a unique --name.");
    profile = { agent, enabled: true, id: randomUUID(), model: "", name: options.get("--name")!, scope: catalogScope(agent), surface: "auto" };
    items.push(profile);
  } else {
    profile = lookup(items, ref, "profile");
    if (action === "get") return profile;
    if (action === "recover") return invoke("recoverGlobalProfile", [profile.id], options.has("--confirm"));
    if (action === "files") {
      if (catalogClient(profile.agent)?.mode === "managed" && profile.scope === "global") {
        return managedClientFiles(CONFIGDIR, profile.agent);
      }
      if ((isCatalogAgent(profile.agent) || profile.agent === "antigravity") && profile.scope !== "global") return [catalogProfileDir(CONFIGDIR, profile)];
      const { agent, settingsFile, configFile, codexHome } = profile;
      return invoke("previewGlobalProfileFiles", [{ agent, settingsFile, configFile, codexHome }]);
    }
    if (action === "open" || action === "stop" || action === "command") {
      if (surface !== undefined && surface !== "cli" && surface !== "app") throw new Error("Expected cli or app.");
      const request = { profileId: profile.id, surface: resolveProfileOpenSurface(profile, surface) };
      if (action === "command") return invoke("getProfileOpenCommand", [request], options.has("--confirm"));
      return invoke(action === "open" ? "openProfile" : "stopProfile", [request], options.has("--confirm"));
    }
    if (action === "remove") {
      confirmed(options);
      items.splice(items.indexOf(profile), 1);
      return persist(config, options, () => ({ removed: profile.id }));
    }
    if (action !== "update" || !profiles.some(flag => options.has(flag))) throw new Error("Supply agent update options. See agent --help.");
  }
  const patch = options.has("--data") ? data(options) : {};
  if ("id" in patch || "agent" in patch) throw new Error("Profile id and agent are read-only.");
  for (const flag of ["name", "model", "scope", "surface", "enabled"]) {
    const value = options.get("--" + flag);
    if (value === undefined) continue;
    if (flag === "enabled" && !["true", "false"].includes(value)) throw new Error("--enabled requires true or false.");
    patch[flag] = flag === "enabled" ? value === "true" : value;
  }
  mergePatch(profile, patch);
  validateInput(profile, "ProfileConfig");
  if (profile.botConfigId && !config.botConfigs.some(bot => bot.id === profile.botConfigId)) throw new Error("Unknown botConfigId. Use bot list.");
  if (!profile.name.trim() || (patch.name && items.some(p => p !== profile && p.name.toLowerCase() === profile.name.toLowerCase()))) {
    throw new Error("Use a unique, nonempty profile name.");
  }
  if (profile.agent === "claude-design" && profile.model) throw new Error("Claude Design does not accept a default model.");
  const support = profileScopeSupport(profile.agent);
  if (!support.miwu && profile.scope !== "global") throw new Error("This client cannot isolate settings. Use --scope global.");
  if (!support.global && profile.scope !== "miwu") {
    throw new Error("This agent requires scope miwu.");
  }
  const client = catalogClient(profile.agent);
  const surfaces = client ? [client.surface] : profileOpenSurfaces({ ...profile, surface: "auto" });
  if (profile.surface && profile.surface !== "auto" && !surfaces.includes(profile.surface)) throw new Error("Unsupported surface. See agent types.");
  if (surfaces.length === 1) profile.surface = surfaces[0];
  if (profile.enabled) {
    checkProfileModels(config, profile);
    if (action === "add" || patch.enabled === true) config.profile.enabled = true;
  }
  config.profile.profiles = enforceSingleEnabledGlobalProfilePerAgent(items, items.indexOf(profile));
  const disabled = items.filter((p, i) => p.enabled && !config.profile.profiles[i].enabled).map(p => p.id);
  return { ...await persist(config, options, saved => saved.profile.profiles.find(p => p.id === profile.id)), disabled };
}

async function keyCommand(action: string, args: string[]) {
  const flags = ["add", "update"].includes(action) ? ["--name", "--data", "--stdin", "--dry-run", ...(action === "update" ? ["--clear"] : [])] :
    action === "remove" ? ["--confirm", "--dry-run"] : [];
  const count = action === "add" || action === "list" ? 0 : 1;
  const { options, values: [ref] } = parse(args, count, count, flags);
  const config = await loadSettings();
  const keys = structuredClone(config.APIKEYS);
  if (action === "list") return keys;
  const key: AppConfig["APIKEYS"][number] = action === "add" ? {
    id: randomUUID(), createdAt: new Date().toISOString(), name: options.get("--name"), key: "sk-miwu-" + randomBytes(32).toString("base64url")
  } : lookup(keys, ref, "key");
  if (action === "get") return key;
  if (action === "remove") {
    confirmed(options);
    keys.splice(keys.indexOf(key), 1);
  } else {
    if (action === "add") {
      if (!key.name) throw new Error("Supply --name.");
      keys.push(key);
    } else if (action !== "update" || !["--name", "--stdin", "--data", "--clear"].some(flag => options.has(flag))) {
      throw new Error("Supply key update options. See key --help.");
    }
    if (options.has("--clear")) {
      for (const field of options.get("--clear")!.split(",")) {
        if (field !== "expiresAt" && field !== "limits") throw new Error("Use --clear limits,expiresAt or one of those fields.");
        delete key[field];
      }
    }
    if (options.has("--data")) {
      const patch = data(options);
      if (Object.keys(patch).some(k => !["limits", "expiresAt"].includes(k))) throw new Error("Use --data for limits or expiresAt only.");
      mergePatch(key, patch);
    }
    if (options.has("--name")) key.name = options.get("--name");
    if (options.has("--stdin")) {
      if (process.stdin.isTTY) throw new Error("Pipe one key to stdin.");
      key.key = readFileSync(0, "utf8").trim();
      if (!key.key || /\s/.test(key.key) || keys.some(k => k !== key && k.key === key.key)) throw new Error("Use one unique key without whitespace.");
    }
    validateInput(key, "ApiKeyConfig");
    if (key.expiresAt && !Number.isFinite(Date.parse(key.expiresAt))) throw new Error("Invalid expiration time.");
    if (Object.values(key.limits ?? {}).some(limit => !Number.isSafeInteger(limit) || limit <= 0)) throw new Error("Use positive integer limits.");
  }
  const dryRun = options.has("--dry-run");
  const saved = dryRun ? keys : (await saveKeys(keys, config.APIKEYS)).APIKEYS;
  return { dryRun, owner: owner(), result: action === "remove" ? { removed: key.id } : saved.find(k => k.id === key.id) };
}

function child(container: unknown, key: string): unknown {
  if (Array.isArray(container) && /^(0|[1-9]\d*)$/.test(key) && Number(key) < container.length) return container[Number(key)];
  if (isObject(container) && Object.hasOwn(container, safeKey(key))) return container[key];
  throw new Error("Unknown path. See config get and config schema.");
}

function editPath(config: AppConfig, action: string, path: string, value: unknown) {
  const parts = path.split(".").map(safeKey);
  const key = parts.pop()!;
  const parent = parts.reduce<unknown>(child, config);
  if (action === "append") {
    const items = child(parent, key);
    if (!Array.isArray(items)) throw new Error("Append requires an array.");
    items.push(value);
  } else if (Array.isArray(parent)) {
    child(parent, key);
    if (action === "unset") parent.splice(Number(key), 1);
    else parent[Number(key)] = value;
  } else if (isObject(parent)) {
    if (action === "unset") {
      child(parent, key);
      delete parent[key];
    } else parent[key] = value;
  } else throw new Error("Invalid settings path.");
}

async function configCommand(action: string, args: string[], reveal: boolean) {
  if (action === "schema") return describeInput(parse(args, 0, 1).values[0] ?? "AppConfig");
  if (action === "get") {
    const [path] = parse(args, 0, 1).values;
    const saved = await loadSettings();
    const config = reveal ? saved : redact(saved);
    return path ? path.split(".").reduce<unknown>(child, config) : config;
  }
  if (!["patch", "set", "unset", "append"].includes(action)) throw new Error("Unknown config action.");
  const count = ["set", "append"].includes(action) ? 2 : 1;
  const { options, values: [path, input] } = parse(args, count, count, action === "unset" ? [...edits, "--confirm"] : edits);
  if (action === "unset") confirmed(options);
  const config = await loadSettings();
  checkRevision(config, options);
  const before = structuredClone(config);
  const patch = action === "patch" ? readObject(path) : undefined;
  const fields = patch ? Object.keys(patch) : [path.split(".")[0]];
  if (fields.some(field => ["configRevision", "APIKEYS", "APIKEY"].includes(field))) {
    throw new Error("Revision is read-only. Manage API keys with key commands.");
  }
  if (patch) mergePatch(config, patch);
  else editPath(config, action, path, action === "unset" ? undefined : readJson(input));
  validateInput(config, "AppConfig");
  if (fields.includes("trayWidgets") && !fields.includes("trayWindowModules")) {
    config.trayWindowModules = [...new Set([...config.trayWidgets.map(item => item.type), "footer" as const])];
  }
  if (fields.includes("botConfigs")) {
    const removed = before.botConfigs.filter(old => !config.botConfigs.some(bot => bot.id === old.id));
    for (const profile of config.profile.profiles) {
      if (removed.some(bot => bot.id === profile.botConfigId)) delete profile.botConfigId;
    }
  }
  if (fields.includes("theme")) {
    if (fields.length !== 1) throw new Error("Set theme separately.");
    if (!options.has("--dry-run")) await invoke("setThemePreference", [config.theme]);
    return { dryRun: options.has("--dry-run"), theme: config.theme };
  }
  if (config.gateway.coreHost !== before.gateway.coreHost || config.gateway.corePort !== before.gateway.corePort) {
    throw new Error("Internal gateway address is read-only.");
  }
  if (config.PORT !== before.PORT || config.HOST !== before.HOST ||
      config.gateway.port !== before.gateway.port || config.gateway.host !== before.gateway.host) {
    const port = config.PORT !== before.PORT ? config.PORT : config.gateway.port;
    const host = (config.HOST !== before.HOST ? config.HOST : config.gateway.host).trim();
    if (!host || /[\s/?#@]/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid host or port.");
    config.PORT = config.gateway.port = port;
    config.HOST = config.gateway.host = host;
    const endpoint = host === "0.0.0.0" ? "127.0.0.1" : host;
    config.routerEndpoint = "http://" + (endpoint.includes(":") && !endpoint.startsWith("[") ? "[" + endpoint + "]" : endpoint) + ":" + port;
  }
  if (fields.includes("Providers")) {
    config.Providers.forEach(checkProvider);
    if (new Set(config.Providers.map(p => p.name.toLowerCase())).size !== config.Providers.length) throw new Error("Duplicate provider name.");
  }
  if (fields.includes("profile")) {
    if (!isDeepStrictEqual(before.profile.codex, config.profile.codex) || !isDeepStrictEqual(before.profile.claudeCode, config.profile.claudeCode)) {
      throw new Error("Use agent update or profile.profiles to edit agent settings.");
    }
    for (const p of config.profile.profiles) {
      if (!p.id.trim() || !p.name.trim()) throw new Error("Profile name and id are required.");
      if (p.enabled && !isDeepStrictEqual(p, before.profile.profiles.find(item => item.id === p.id))) checkProfileModels(config, p);
    }
    if (new Set(config.profile.profiles.map(p => p.id)).size !== config.profile.profiles.length) throw new Error("Duplicate profile id.");
  }
  checkReferences(before, config);
  return persist(config, options, saved => Object.fromEntries(fields.map(field => [field, saved[field as keyof AppConfig]])));
}

export async function runManagementCommand(group: string, action: string, args: string[]) {
  const reveal = args.includes("--show-secrets");
  const rest = args.filter(arg => arg !== "--show-secrets" && arg !== "--json");
  const value = await dispatch(group, action, rest, reveal);
  if (value === watchFinished) return;
  const schema = group === "describe" || action === "schema" || (group === "rpc" && ["list", "describe"].includes(action)) || (group === "bot" && action === "platforms");
  process.stdout.write(JSON.stringify(reveal || schema ? value ?? null : redact(value ?? null), null, 2) + "\n");
}

async function dispatch(group: string, action: string, args: string[], reveal: boolean): Promise<unknown> {
  const all = action === undefined ? args : [action, ...args];
  switch (group) {
    case "doctor": return doctor(all);
    case "batch": return batchCommand(all, dispatch);
    case "wait": return waitCommand(action, args);
    case "logs": return logsCommand(action, args);
    case "request": return gatewayRequest(all);
    case "describe": {
      if (!all.length) return { schemaVersion: 1, commands: Object.keys(commands), rpc: ["rpc", "list"], fallback: ["help", "<group>", "<action>", "--json"] };
      if (action === "rpc" && args.length === 1) return describeMethod(args[0]);
      const name = all.join(" ");
      if (!Object.hasOwn(commands, name)) throw Error("Unknown command specification. Use help <group> [action] --json.");
      const spec = commands[name];
      return { schemaVersion: 1, command: all, ...spec, ...(name === "batch" ? { actions: batchActions } : {}),
        ...(spec.inputSchema ? { schema: describeInput(spec.inputSchema) } : {}) };
    }
    case "overview": case "tray": return panelCommand(group, action, args);
    case "balance": return balanceCommand(action, args);
    case "rule": case "mcp": case "bot": case "plugin": case "fusion": return resourceCommand(group, action, args);
    case "provider": return providerCommand(action, args);
    case "model": return modelCommand(action, args);
    case "profile":
    case "agent": return agentCommand(action, args);
    case "key": return keyCommand(action, args);
    case "config": return configCommand(action, args, reveal);
    case "gateway": {
      const { options } = parse(args, 0, 0, action === "stop" ? ["--confirm"] : []);
      if (action === "status" && owner() === "offline") return { owner: owner(), state: "offline" };
      const method = action === "start" ? "startGateway" : action === "stop" ? "stopGateway" :
        action === "status" ? "getGatewayStatus" : action === "restart" ? "restartGateway" : undefined;
      if (!method) throw new Error("Unknown gateway action.");
      return { owner: owner(), ...await invoke(method, [], options.has("--confirm")) as object };
    }
    case "rpc": {
      if (action === "list") { parse(args, 0); return { owner: owner(), methods: managementActions }; }
      if (action === "describe") return describeMethod(parse(args, 1).values[0]);
      if (action !== "call") throw new Error("Use rpc list, describe or call.");
      const { options, values: [method, input] } = parse(args, 1, 2, ["--confirm"]);
      if (!isManagementMethod(method)) throw new Error("Unknown method. See rpc list.");
      const params = input ? readJson(input) : [];
      if (!Array.isArray(params)) throw new Error("Expected a JSON array of positional arguments.");
      return invoke(method, params, options.has("--confirm"));
    }
    default: throw new Error("Unknown management command.");
  }
}
