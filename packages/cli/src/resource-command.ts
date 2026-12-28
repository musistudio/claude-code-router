import { mergeGlobalMcpServers, retainHostedMcpAccess } from "@miwu/core/contracts/mcp";
import { browserGrant } from "@miwu/core/contracts/plugin-browser";
import { randomUUID } from "node:crypto";
import type { pluginService } from "@miwu/core/plugins/service";
import { checkPlugin, initPlugin, localPlugin, pluginDirectory, pluginFromCandidate } from "./plugin-project";
import { debugPlugin } from "./plugin-debug";
import { cliCommandName } from "./help";
import { createDefaultAppConfig } from "@miwu/core/config/default-config";
import type {
  AppConfig, BotGatewaySavedConfig, BotGatewayQrLoginWaitResult, BotGatewayQrLoginStartResult, GatewayMcpServerConfig, PluginMarketplaceEntry, RouterRule, VirtualModelProfileConfig
} from "@miwu/core/contracts/app";
import { botGatewayPlatformSpecs, createBotGatewayStateDir, createBotGatewayTenantId, isBotGatewayIntegrationConfigField } from "@miwu/core/agents/bot-gateway/platforms";
import { replacePinnedExtension, resolvePluginInstallPlan, restorePinnedExtension } from "@miwu/core/plugins/install";
import { ModelRegistry } from "@miwu/core/routing/model-registry";
import { virtualModelProfilesUseMediaTools } from "@miwu/core/media/fusion-tools";
import { MEDIA_IMAGE_GENERATE_TOOL_PREFIX, MEDIA_IMAGE_EDIT_TOOL_PREFIX, MEDIA_VIDEO_START_TOOL_PREFIX,
  MEDIA_JOB_GET_TOOL_PREFIX, MEDIA_JOB_CANCEL_TOOL_PREFIX } from "@miwu/core/contracts/app";
import { rewriteModelTargets } from "@miwu/core/routing/provider-references";
import { checkRevision, confirmed, data, edits, lookup, parse, persist, type Options } from "./edits";
import { isObject, mergePatch, readObject, validateInput } from "./inputs";
import { invoke, loadSettings, owner } from "./management-client";

type Resource = "rule" | "mcp" | "bot" | "plugin" | "fusion";

export async function resourceCommand(group: Resource, action: string, args: string[]) {
  if (group === "bot" && action === "platforms") {
    parse(args, 0);
    return botGatewayPlatformSpecs;
  }
  if (group === "bot" && ["login", "wait", "cancel"].includes(action)) {
    const { values: [ref] } = parse(args, 1);
    return botLogin(action, ref);
  }
  if (group === "plugin" && action === "login") {
    const { options, values: [id] } = parse(args, 1, 1, ["--url", "--confirm"]);
    const url = options.get("--url");
    if (!url) throw Error("Use plugin login <id> --url <granted-url> --confirm.");
    return invoke("loginPluginBrowser", [id, url], options.has("--confirm"));
  }
  if (group === "plugin" && action === "marketplace") {
    parse(args, 0);
    return invoke("getPluginMarketplace");
  }
  if (group === "plugin" && action === "init") return initPlugin(args, cliCommandName());
  if (group === "plugin" && action === "status") {
    const { values: [ref] } = parse(args, 0, 1);
    const items = (await loadSettings()).plugins;
    const live = owner() === "offline" ? [] : await invoke("getPluginStatus") as ReturnType<typeof pluginService.getStatus>;
    const ids = new Set([...items, ...live].map(item => item.id));
    if (ref && !ids.has(ref)) throw new Error("Unknown plugin. See plugin list.");
    return { owner: owner(), plugins: [...ids].filter(id => !ref || id === ref).map(id => {
      const saved = items.find(item => item.id === id);
      return { id, installed: !!saved, enabled: !!saved && saved.enabled !== false, state: "not-loaded",
        ...(saved?.permissions?.includes("browser") ? { browser: false, browserGrant: saved.browserGrant ?? null } : {}),
        ...live.find(item => item.id === id) };
    }) };
  }
  if (group === "plugin" && (action === "check" || action === "debug")) {
    const { values: [ref], options } = parse(args, 1, 1, action === "debug" ?
      ["--confirm", "--timeout", "--mode", "--path", "--method", "--body", "--config", "--browser", "--connector", "--screenshot"] : []);
    if (action === "debug" && !options.has("--confirm")) throw new Error("Debug executes trusted plugin code. Review it first and pass --confirm.");
    const directory = pluginDirectory(ref);
    const candidate = directory ? await localPlugin(directory) : undefined;
    const item = candidate ? pluginFromCandidate(candidate) : lookup((await loadSettings()).plugins, ref, "plugin");
    const { warnings, file } = checkPlugin(item);
    if (action === "debug") return debugPlugin({ ...item, module: file }, options);
    const { id, module, version, runtime, permissions, surfaces, enabled } = item;
    return { ok: true, id, module, version, runtime, permissions, surfaces, enabled, dependencies: candidate?.dependencies, warnings,
      ...(permissions?.includes("browser") ? { browserGrant: item.browserGrant ?? null, requiresBrowserGrant: !item.browserGrant } : {}) };
  }
  const flags: string[] = group === "rule" ? ["--agent"] : [];
  if (action === "add" || action === "update" || (group === "plugin" && action === "grant-browser")) {
    flags.push(...edits, "--data");
    if (group === "bot") flags.push("--auth", "--fields", "--name");
    if (group === "fusion" && action === "add") flags.push("--model", "--vision", "--search", "--image", "--video");
    if (group === "plugin") flags.push("--confirm");
  } else if (action === "remove" || (group === "plugin" && ["install", "rollback", "enable", "disable", "revoke-browser"].includes(action))) {
    flags.push(...edits, "--confirm");
  } else if (group === "rule" && action === "move") flags.push(...edits);
  else if (!["list", "get"].includes(action) && !(group === "mcp" && action === "tools") && !(group === "plugin" && action === "open")) {
    throw new Error("Unknown action. See help " + group + ".");
  }
  const count = action === "list" ? 0 : action === "move" ? 2 : 1;
  const { options, values: [ref, extra] } = parse(args, count, action === "open" ? 2 : count, flags);
  if (flags.includes("--confirm")) confirmed(options);
  const config = await loadSettings();
  checkRevision(config, options);
  switch (group) {
    case "plugin": return plugin(config, action, ref, options, extra);
    case "mcp": return mcp(config, action, ref, options);
    case "rule": return rule(config, action, ref, options, extra);
    case "bot": return bot(config, action, ref, options);
    case "fusion": return fusion(config, action, ref, options);
  }
}

async function plugin(config: AppConfig, action: string, ref: string, options: Options, appId?: string) {
  const items = config.plugins;
  if (action === "list") return { plugins: items, providerPlugins: config.providerPlugins ?? [] };
  if (action === "install") {
    const local = pluginDirectory(ref);
    const candidate = local ? await localPlugin(local) : undefined;
    const warnings = candidate ? checkPlugin(pluginFromCandidate(candidate), true).warnings : [];
    const market = !local || candidate?.dependencies.length ? await invoke("getPluginMarketplace") as PluginMarketplaceEntry[] : [];
    const root = local ? candidate : market.find(item => item.id === ref);
    if (!root?.id || (!root.modulePath && !root.apps?.length)) throw new Error("Use a marketplace ID or a directory such as ./my-plugin.");
    const current = items.find(item => item.id === root.id);
    const plan = resolvePluginInstallPlan(root, market, items.filter(item => item !== current));
    if (plan.missing.length) throw new Error("Missing or incompatible dependencies: " + plan.missing.join(", "));
    for (const item of plan.items) {
      const next = pluginFromCandidate(item);
      if (item.id === root.id && warnings.length) next.enabled = false;
      if (current && item.id === root.id) {
        if (local) {
          if (current.integrity || !current.module || current.module !== next.module || current.runtime !== next.runtime) {
            throw new Error("Another release uses this plugin ID. Choose a different ID or explicitly remove it first.");
          }
          items[items.indexOf(current)] = { ...current, ...next, enabled: current.enabled !== false && next.enabled, browserGrant: undefined, applicationGrant: undefined };
        } else items[items.indexOf(current)] = replacePinnedExtension(current, root);
      } else {
        items.push(next);
      }
    }
    return { ...await persist(config, options, saved => saved.plugins.filter(p => plan.items.some(item => item.id === p.id))), warnings };
  }
  if (action === "add") {
    if (items.some(item => item.id === ref)) throw new Error("Plugin is already installed.");
    const value = data(options);
    if ("id" in value || "previousRelease" in value) throw new Error("Plugin identity and release history are managed.");
    const item = { enabled: true, ...value, id: ref };
    validateInput(item, "GatewayPluginConfig");
    items.push(item);
  } else {
    const item = lookup(items, ref, "plugin");
    if (action === "get") return item;
    if (action === "open") return invoke("openPluginApp", appId ? [ref, appId] : [ref]);
    if (action === "remove") items.splice(items.indexOf(item), 1);
    if (action === "enable" || action === "disable") {
      if (action === "enable") checkPlugin(item);
      item.enabled = action === "enable";
    }
    if (action === "grant-browser") {
      if (!item.permissions?.includes("browser")) throw Error("The plugin must declare the browser permission.");
      item.browserGrant = browserGrant(data(options));
    }
    if (action === "revoke-browser") delete item.browserGrant;
    if (action === "rollback") items[items.indexOf(item)] = restorePinnedExtension(item);
    if (action === "update") {
      const patch = data(options);
      if (["id", "integrity", "module", "runtime", "version", "previousRelease"].some(key => key in patch)) {
        throw new Error("Use plugin install or rollback to change releases.");
      }
      mergePatch(item, patch);
      if (!item.permissions?.includes("browser")) {
        if (patch.browserGrant) throw Error("The plugin must declare the browser permission.");
        delete item.browserGrant;
      }
      validateInput(item, "GatewayPluginConfig");
    }
  }
  return persist(config, options, saved => action === "remove" ? { removed: ref } : lookup(saved.plugins, ref, "plugin"));
}

function mcp(config: AppConfig, action: string, ref: string, options: Options) {
  const items = structuredClone(mergeGlobalMcpServers(config));
  if (action === "list") return items;
  if (action === "add") {
    if (items.some(item => item.name.toLowerCase() === ref.toLowerCase())) throw new Error("Duplicate MCP server.");
    const patch = data(options);
    const defaults = !patch.transport || patch.transport === "stdio" ?
      { transport: "stdio", args: [], env: {}, stdioMessageMode: "newline-json" } : { headers: {} };
    const input: unknown = { ...defaults, mode: config.toolHub.enabled ? "deferred" : "direct", protocolVersion: "2025-03-26", requestTimeoutMs: 60000, startupTimeoutMs: 600000,
      ...patch, name: ref };
    validateInput(input, "GatewayMcpServerConfig");
    items.push(input as GatewayMcpServerConfig);
  }
  const server = lookup(items, ref, "MCP server");
  if (action === "get") return server;
  if (action === "tools") return invoke("listMcpServerTools", [server]);
  if (action === "remove") {
    if (config.virtualModelProfiles?.some(p => isObject(p.metadata?.fusionTool) && p.metadata.fusionTool.mcpServerName === server.name)) {
      throw new Error("Server still used by a Fusion profile. Update it first.");
    }
    items.splice(items.indexOf(server), 1);
  } else {
    if (action === "update") {
      const patch = data(options);
      if ("name" in patch || "transport" in patch && patch.transport !== server.transport) throw new Error("Server name and transport are fixed.");
      mergePatch(server, patch);
    }
    validateInput(server, "GatewayMcpServerConfig");
    if (server.transport === "stdio" ? !server.command.trim() : !/^https?:\/\//i.test(server.url) || !URL.canParse(server.url)) {
      throw new Error("Provide a command for stdio or HTTP(S) URL for remote MCP.");
    }
  }
  config.toolHub.serverTools = retainHostedMcpAccess(config, items);
  config.agent.mcpServers = items;
  config.toolHub.mcpServers = [];
  return persist(config, options, saved => action === "remove" ? { removed: server.name } : lookup(saved.agent.mcpServers, ref, "MCP server"));
}

function rule(config: AppConfig, action: string, ref: string, options: Options, position?: string) {
  const agent = options.get("--agent");
  const profile = agent ? lookup(config.profile.profiles, agent, "profile") : undefined;
  const router = profile ? profile.routing ??= { enabled: true, rules: [] } : config.Router;
  const items = router.rules;
  if (action === "list") return items;
  if (action === "add") {
    if (items.some(item => item.id === ref)) throw new Error("Duplicate rule ID.");
    items.push({ enabled: true, id: ref, name: ref, type: "model-prefix" });
  }
  const item: RouterRule = lookup(items, ref, "rule");
  if (action === "get") return item;
  if (action === "remove") items.splice(items.indexOf(item), 1);
  else if (action === "move") {
    const index = Number(position);
    if (!Number.isInteger(index) || index < 0 || index >= items.length) throw new Error("Use a zero-based rule index.");
    items.splice(items.indexOf(item), 1);
    items.splice(index, 0, item);
  } else {
    const patch = data(options);
    if ("id" in patch) throw new Error("Rule ID is fixed.");
    // Saved rules also carry normalized conditions and rewrites. The runtime
    // reads those first, so update both representations when editing shortcuts.
    if ("pattern" in patch && "condition" in patch) throw new Error("Use either pattern or condition.");
    if ("pattern" in patch) {
      item.type = "model-prefix";
      delete item.condition;
    }
    if ("condition" in patch) {
      item.type = "condition";
      delete item.pattern;
    }
    if (["target", "rewrite", "rewrites"].filter(field => field in patch).length > 1) {
      throw new Error("Use target, rewrite or rewrites separately.");
    }
    if ("target" in patch) {
      const previous = item.rewrites ?? (item.rewrite ? [item.rewrite] : []);
      const other = previous.filter(r => r.key !== "request.body.model");
      delete item.rewrite;
      delete item.rewrites;
      if (other.length) item.rewrites = [...other, { key: "request.body.model", operation: "set", value: String(patch.target) }];
    } else if ("rewrites" in patch || "rewrite" in patch) {
      delete item.target;
      delete item.rewrite;
      delete item.rewrites;
    }
    mergePatch(item, patch);
    validateInput(item, "RouterRule");
    if (item.type === "model-prefix" ? !item.pattern?.trim() : item.type === "condition" ? !item.condition?.left : !item.script?.file && !item.script?.source) {
      throw new Error("Supply a pattern, condition or script for the selected type.");
    }
    if (item.type !== "script" && !item.target && !item.rewrite && !item.rewrites?.length) throw new Error("Supply target or rewrites.");
    const registry = new ModelRegistry(config);
    const rewritten = (item.rewrites ?? (item.rewrite ? [item.rewrite] : [])).filter(r => r.key === "request.body.model").map(r => r.value);
    for (const id of [item.target, ...rewritten, ...item.fallback?.models ?? []]) {
      if (id && !registry.isConfigured(id)) throw new Error("Select a configured model from model list.");
    }
  }
  return persist(config, options, saved => agent ? lookup(saved.profile.profiles, agent, "profile").routing : saved.Router.rules);
}
async function botLogin(action: string, ref: string) {
  if (action === "login") {
    const config = lookup((await loadSettings()).botConfigs, ref, "bot");
    const result = await invoke("startBotGatewayQrLogin", [{ config }]) as BotGatewayQrLoginStartResult;
    if (owner() === "desktop") {
      try {
        await invoke("openBotGatewayQrWindow", [{ sessionId: result.sessionId, url: result.qrCodeUrl, waitForScan: false }]);
      } catch (error) {
        await invoke("cancelBotGatewayQrLogin", [{ sessionId: result.sessionId }]).catch(() => undefined);
        throw error;
      }
    }
    return result;
  }
  const request = { sessionId: ref };
  const result = await invoke(action === "wait" ? "waitBotGatewayQrLogin" : "cancelBotGatewayQrLogin", [request]) as BotGatewayQrLoginWaitResult;
  if (action === "wait" && result.confirmed) {
    const config = await loadSettings();
    const item = config.botConfigs.find(bot => bot.id === result.botConfigId);
    if (!item || item.botGateway.platform !== "weixin-ilink" || item.botGateway.authType !== "qr_login") {
      throw new Error("QR login finished, but the original bot was removed or changed.");
    }
    const { stateDir, tenantId, integrationId } = result;
    Object.assign(item.botGateway, { stateDir, tenantId, integrationId });
    await persist(config, new Map(), () => result);
  }
  if (owner() === "desktop" && (action === "cancel" || ["already_bound", "confirmed", "expired", "failed"].includes(result.status))) {
    await invoke("closeBotGatewayQrWindow", [request]);
  }
  return result;
}

function bot(config: AppConfig, action: string, ref: string, options: Options) {
  const items = config.botConfigs;
  if (action === "list") return items;
  const name = options.get("--name");
  if (action === "add") {
    if (!name || items.some(item => item.name.toLowerCase() === name.toLowerCase())) throw new Error("Supply a unique --name.");
    const id = randomUUID();
    items.push({ id, name, botGateway: { ...createDefaultAppConfig().botGateway, platform: ref, enabled: true,
      acknowledgeEvents: true, integrationId: id, tenantId: createBotGatewayTenantId(name), stateDir: createBotGatewayStateDir(id) } });
  }
  const item: BotGatewaySavedConfig = action === "add" ? items.at(-1)! : lookup(items, ref, "bot");
  if (action === "get") return item;
  if (action === "remove") {
    items.splice(items.indexOf(item), 1);
    for (const profile of config.profile.profiles) {
      if (profile.botConfigId === item.id) delete profile.botConfigId;
    }
    return persist(config, options, () => ({ removed: item.id }));
  }
  if (name) item.name = name;
  const gateway = item.botGateway;
  const platform = botGatewayPlatformSpecs.find(spec => spec.value === gateway.platform);
  const auth = options.get("--auth") ?? (gateway.authType || platform?.auth[0]?.value);
  const spec = platform?.auth.find(type => type.value === auth);
  if (!spec) throw new Error("Unknown bot platform or authentication method. See bot platforms.");
  if (gateway.authType !== spec.value) {
    gateway.credentials = {};
    gateway.integrationConfig = {};
    gateway.authType = spec.value;
    gateway.createIntegration = spec.value !== "qr_login";
  }
  if (options.has("--fields")) {
    if (options.get("--fields") === "-" && options.get("--data") === "-") throw new Error("Use stdin once.");
    for (const [key, value] of Object.entries(readObject(options.get("--fields")!))) {
      if (!spec.fields.some(field => field.key === key) || typeof value !== "string") throw new Error("Invalid field. See bot platforms.");
      const target = isBotGatewayIntegrationConfigField(gateway.platform, key) ? gateway.integrationConfig : gateway.credentials;
      target[key] = value;
    }
  }
  if (options.has("--data")) {
    const patch = data(options);
    if ("platform" in patch || "authType" in patch) throw new Error("Use --auth to change authentication.");
    mergePatch(gateway, patch);
  }
  validateInput(item, "BotGatewaySavedConfig");
  for (const field of spec.fields) {
    const value = gateway.credentials[field.key] ?? gateway.integrationConfig[field.key];
    if (field.required && (typeof value !== "string" || !value.trim())) throw new Error("Supply " + field.key + " via --fields.");
  }
  if (gateway.platform === "weixin-ilink") gateway.streamReplies = false;
  item.updatedAt = new Date().toISOString();
  return persist(config, options, saved => lookup(saved.botConfigs, item.id, "bot"));
}

function fusion(config: AppConfig, action: string, ref: string, options: Options) {
  const items = config.virtualModelProfiles ??= [];
  const hadMedia = virtualModelProfilesUseMediaTools(items);
  if (action === "list") return items;
  if (action === "add") {
    const model = options.get("--model");
    if (!model || !new ModelRegistry(config).isConfigured(model)) throw new Error("Provide --model from model list.");
    if (items.some(p => p.id === ref || [p.key, ...p.match.exactAliases].some(alias => alias.toLowerCase() === ref.toLowerCase()))) {
      throw new Error("Duplicate Fusion name.");
    }
    const profile: VirtualModelProfileConfig = {
      id: ref, key: ref, displayName: ref, enabled: true, baseModel: { mode: "fixed", fixedModel: model },
      execution: { clientToolsPolicy: "allow", mode: "tool_loop", streamMode: "optimistic" },
      match: { exactAliases: [ref], prefixes: [], suffixes: [] },
      materialization: { displayNameTemplate: "{profileDisplayName}", enabled: true, includeInGatewayModels: true }, tools: []
    };
    const suffix = ref.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "fusion";
    const mount = (name: string) => {
      profile.tools.push({ name, visibility: "internal" });
      return name;
    };
    const registry = new ModelRegistry(config);
    for (const flag of ["--vision", "--image", "--video"]) {
      if (options.has(flag) && !registry.isConfigured(options.get(flag))) throw new Error("Unknown model for " + flag + ".");
    }
    const metadata: Record<string, unknown> = {};
    if (options.has("--vision")) {
      profile.execution.matchMultimodal = true;
      metadata.fusionVision = { modelSelector: options.get("--vision"), toolName: mount("vision_understand_" + suffix) };
    }
    if (options.has("--search")) {
      profile.execution.matchWebSearch = true;
      metadata.fusionWebSearch = { provider: options.get("--search"), toolName: mount(suffix + "_web_search") };
    }
    const media: Record<string, unknown> = {};
    if (options.has("--image")) {
      media.imageModelSelector = options.get("--image");
      media.imageGenerateToolName = mount(MEDIA_IMAGE_GENERATE_TOOL_PREFIX + "_" + suffix);
      media.imageEditToolName = mount(MEDIA_IMAGE_EDIT_TOOL_PREFIX + "_" + suffix);
    }
    if (options.has("--video")) {
      media.videoModelSelector = options.get("--video");
      media.videoStartToolName = mount(MEDIA_VIDEO_START_TOOL_PREFIX + "_" + suffix);
      media.jobGetToolName = mount(MEDIA_JOB_GET_TOOL_PREFIX + "_" + suffix);
      media.jobCancelToolName = mount(MEDIA_JOB_CANCEL_TOOL_PREFIX + "_" + suffix);
    }
    if (Object.keys(media).length) metadata.fusionMedia = media;
    if (profile.tools.length) profile.metadata = metadata;
    items.push(profile);
  }
  const item: VirtualModelProfileConfig = lookup(items, ref, "Fusion profile");
  if (action === "get") return item;
  if (action === "remove") {
    const aliases = [item.key, item.displayName, ...item.match.exactAliases].map(s => s.replace(/^fusion\//i, "").toLowerCase());
    rewriteModelTargets(config, value => {
      if (!aliases.includes(value.replace(/^fusion\//i, "").toLowerCase())) return value;
      if (!item.baseModel?.fixedModel) throw new Error("Reassign references to this Fusion profile before removing it.");
      return item.baseModel.fixedModel;
    });
    for (const p of config.profile.profiles) if (p.availableModels) p.availableModels = [...new Set(p.availableModels)];
    items.splice(items.indexOf(item), 1);
  } else {
    const patch = action === "add" && !options.has("--data") ? {} : data(options);
    if ("id" in patch) throw new Error("Fusion ID is fixed.");
    if (action === "add" && item.tools.length && "tools" in patch) throw new Error("Use tool flags or an explicit tools list separately.");
    mergePatch(item, patch);
    validateInput(item, "VirtualModelProfileConfig");
    const registry = new ModelRegistry(config);
    if (item.baseModel?.mode === "fixed" && !registry.isConfigured(item.baseModel.fixedModel ?? "")) throw new Error("Unknown base model.");
    if (!item.tools.length || item.tools.some(tool => !tool.name.trim()) || new Set(item.tools.map(t => t.name)).size !== item.tools.length) {
      throw new Error("Supply unique tool names in tools.");
    }
    for (const [key, type] of Object.entries({ fusionVision: "VirtualModelFusionVisionConfig", fusionWebSearch: "VirtualModelFusionWebSearchConfig",
      fusionMedia: "VirtualModelFusionMediaConfig", fusionTool: "VirtualModelFusionCustomToolConfig" })) {
      if (item.metadata?.[key]) validateInput(item.metadata[key], type);
    }
  }
  const usesMedia = virtualModelProfilesUseMediaTools(items);
  if (hadMedia || usesMedia) config.mediaTools.enabled = usesMedia || !!config.toolHub.serverTools?.imageModel;
  return persist(config, options, saved => action === "remove" ? { removed: item.id } : lookup(saved.virtualModelProfiles ?? [], item.id, "Fusion profile"));
}
