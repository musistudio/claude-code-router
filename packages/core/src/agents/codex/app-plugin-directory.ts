import type { createCodexAppRemoteSource } from "@miwu/core/agents/codex/app-remote-source";
import { privatePluginTools } from "@miwu/core/agents/codex/remote-cli-runtime";
import type { CodexRemotePlugin, CodexRemotePluginDetail } from "@miwu/core/contracts/codex-remote";

type Source = NonNullable<ReturnType<typeof createCodexAppRemoteSource>>;
const { serviceId } = privatePluginTools();

// A card obtained over HTTPS can open a local plugin/read under the generic
// hosted marketplace. Match the exact service ID in this session's listing.
export async function readListedPlugin(source: Source, id: unknown) {
  const key = serviceId(id);
  const item = key && source.listed(key);
  if (!item || !item.native || !item.detailRef) return;
  const result = await source.detail(item.detailRef);
  if (!result || source.listed(key) !== item) return;
  const detail = "data" in result ? result.data : undefined;
  const { pluginName, marketplace, remotePluginId } = item.native;
  const { release } = record(item, detail);
  return { plugin: {
    marketplaceName: marketplace, marketplacePath: null, description: release.description,
    summary: {
      id: pluginName + "@" + marketplace, name: pluginName, remotePluginId, version: item.version ?? null,
      source: { type: "remote" }, installed: false, enabled: false, installPolicy: "NOT_AVAILABLE", authPolicy: "ON_USE",
      availability: "AVAILABLE", keywords: [], interface: {
        displayName: item.name, developerName: item.developer ?? null, category: item.category ?? null,
        shortDescription: item.summary ?? "", longDescription: release.description, capabilities: [], screenshots: [], screenshotUrls: []
      }
    },
    skills: release.skills.map(skill => ({ ...skill, enabled: false, path: null, interface: null })),
    mcpServers: detail?.mcpServers ?? [], apps: [], appTemplates: [], hooks: [], shareUrl: null,
    scheduledTasks: null, onboardingSkill: null
  } };
}

function record(item: CodexRemotePlugin, detail?: CodexRemotePluginDetail) {
  const { pluginName, remotePluginId, marketplace } = item.native!;
  // App names are descriptive text, never local connector IDs or installation targets.
  const description = [detail?.description ?? item.summary, detail?.apps.join(", ")].filter(Boolean).join("\n\n");
  return {
    id: remotePluginId, name: pluginName, scope: marketplace === "created-by-me-remote" ? "USER" : "WORKSPACE",
    discoverability: marketplace === "workspace-directory" ? "LISTED" : "UNLISTED",
    status: "ENABLED", is_template: false, installation_policy: "NOT_AVAILABLE", authentication_policy: "ON_USE",
    release: {
      display_name: item.name, version: item.version ?? null, description, keywords: [], app_ids: [],
      skills: detail?.skills.map(name => ({ name, description: "" })) ?? [],
      mcp_servers: detail?.mcpServers.map(key => ({ key })) ?? [],
      interface: {
        display_name: item.name, developer_name: item.developer ?? null, category: item.category ?? null,
        short_description: item.summary ?? "", long_description: description || null,
        capabilities: [], logo_url: null, screenshot_urls: []
      }
    }
  };
}

// Hosted directory pages read the desktop API directly. Only the local, authenticated
// session chooses the remote source. No path, query or plugin ID becomes an RPC target.
export async function readPluginDirectory(url: URL, source: Source) {
  const path = url.pathname.replace(/^\/(?:backend-api\/)?ps\/plugins\//, "");
  const query = url.searchParams;
  const valid = (...keys: string[]) => [...query.keys()].every(k => keys.includes(k) && query.getAll(k).length === 1);
  const id = serviceId(path);
  const scope = query.get("scope");
  const term = (query.get("q") ?? "").trim().toLowerCase();
  const token = query.get("pageToken");
  const limit = Number(query.get("limit") ?? 50);
  if (id) {
    if (!valid("includeSharePrincipals", "useTemplatePresentation") ||
        (query.has("includeSharePrincipals") && query.get("includeSharePrincipals") !== "false")) return;
  } else if (path === "installed") {
    // Hosted details load this alongside the record. Remote packages are not installed here.
    if (!valid("limit", "includeExtensions", "pluginIds") || !Number.isInteger(limit) || limit < 1 || limit > 1000) return;
    return { plugins: [], pagination: { limit, next_page_token: null } };
  } else {
    if (!Number.isInteger(limit) || limit < 1 || limit > 200 || token !== null && !/^miwu-\d{1,5}$/.test(token)) return;
    if (path === "list" || path === "search") {
      if (!valid("scope", "limit", "pageToken", ...(path === "search" ? ["q"] : []))) return;
      if (scope !== "USER" && scope !== "WORKSPACE" && !(path === "search" && scope === null && term)) return;
      if (term.length > 512) return;
    } else if (!["workspace/shared", "workspace/created"].includes(path) || !valid("limit", "pageToken")) return;
  }

  const snapshot = await source();
  if (!snapshot || "error" in snapshot) return;
  const entries = new Map<string, CodexRemotePlugin>();
  const words = term.split(/\s+/);
  for (const { market, plugins } of snapshot.data.catalogs) {
    if ("error" in plugins || market === "shares") continue;
    // The CLI has one combined "created by me" category. Deliver it once on the
    // USER page when the desktop fetches USER and workspace/created in parallel.
    if (!id) {
      if (path === "workspace/created") continue;
      if (path === "workspace/shared" && market !== "shared-with-me") continue;
      if (scope === "WORKSPACE" && market !== "workspace-directory") continue;
      if (scope === "USER" && market !== "created-by-me-remote" && !(path === "search" && market === "shared-with-me")) continue;
    }
    for (const item of plugins.data) {
      const native = item.native;
      if (!native || native.disabled || !item.detailRef || entries.has(native.remotePluginId)) continue;
      if (id && native.remotePluginId !== id) continue;
      if (term) {
        const fields = [item.name, native.pluginName, item.summary, item.developer, item.category, item.version].join(" ").toLowerCase();
        if (!words.every(word => fields.includes(word))) continue;
      }
      entries.set(native.remotePluginId, item);
    }
  }
  if (id) {
    const item = entries.get(id);
    if (!item) return;
    const result = await source.detail(item.detailRef);
    if (!result) return;
    return record(item, "data" in result ? result.data : undefined);
  }
  const offset = token ? Number(token.slice(5)) : 0;
  const end = offset + limit;
  return {
    plugins: [...entries.values()].slice(offset, end).map(item => record(item)),
    pagination: { limit, next_page_token: end < entries.size ? "miwu-" + end : null }
  };
}
