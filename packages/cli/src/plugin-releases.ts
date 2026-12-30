import { createHash } from "node:crypto";
import type { AppConfig, PluginCatalog, PluginMarketplaceEntry } from "@miwu/core/contracts/app";
import {
  applyPluginPlan, checkPluginRequirements, pluginFromCandidate, pluginModules, resolvePluginInstallPlan,
  restorePinnedExtension, type PluginInstallCandidate
} from "@miwu/core/plugins/install";
import { availableUpdates, compareVersions, marketManaged, pluginUpdate, recommendedRelease, releasesFor } from "@miwu/core/plugins/versions";
import { parseCommand } from "./command-spec";
import { checkRevision, confirmed, lookup, persist } from "./edits";
import { invoke, loadSettings } from "./management-client";
import { checkPlugin, localPlugin, pluginDirectory } from "./plugin-project";

async function readCatalog() {
  return await invoke("getPluginCatalog", [true]) as PluginCatalog;
}

function marketTarget(ref: string, market: PluginMarketplaceEntry[], config: AppConfig) {
  const [id, version, extra] = ref.split("@");
  if (!id || version === "" || extra !== undefined) throw Error("Use plugin install <id> or <id>@<version>.");
  const current = config.plugins.find(item => item.id === id);
  const releases = releasesFor(market, id);
  const target = version ? releases.find(item => item.version === version) : recommendedRelease(releases, current);
  if (!target) throw Error("Release not found. See plugin versions " + id + " or specify a directory such as ./my-plugin.");
  if (target.compatible === false) throw Error(`Requires miwu ${target.engines?.miwu}.`);
  if (current && !version && (current.versionPinned || compareVersions(target.version, current.version) === -1)) {
    throw Error("Specify an exact release with plugin install <id>@<version> to change a pinned version or downgrade.");
  }
  return target;
}

export async function pluginReleaseCommand(action: string, args: string[]) {
  const { values: [ref], options } = parseCommand("plugin " + action, args);
  const inspect = action === "versions" || action === "updates";
  if (!inspect) confirmed(options);
  const config = await loadSettings();
  checkRevision(config, options);
  const items = config.plugins;
  if (action === "pin" || action === "unpin" || action === "rollback") {
    const item = lookup(items, ref, "plugin");
    if (action === "rollback") {
      const restored = restorePinnedExtension(item);
      items[items.indexOf(item)] = restored;
      checkPluginRequirements(items, new Set([item.id]));
      if (restored.module && restored.integrity && !options.has("--dry-run")) {
        await invoke("preparePluginModules", [{ modules: [{ id: item.id, modulePath: restored.module, integrity: restored.integrity }] }]);
      }
    } else {
      if (!marketManaged(item)) throw Error("Only marketplace releases support version pinning.");
      if (action === "pin") item.versionPinned = true;
      else delete item.versionPinned;
    }
    return persist(config, options, saved => lookup(saved.plugins, ref, "plugin"));
  }
  if (action === "upgrade" && Boolean(ref) === options.has("--all")) throw Error("Use plugin upgrade <id> or plugin upgrade --all.");
  const directory = action === "install" && pluginDirectory(ref);
  const local = directory ? await localPlugin(directory) : undefined;
  const warnings = local ? checkPlugin(pluginFromCandidate(local), true).warnings : [];
  const catalog = !local || local.dependencies.length ? await readCatalog() : undefined;
  const entries = catalog?.entries ?? [];
  if (inspect && catalog) {
    const { hostVersion, offline, revokedSha256 } = catalog;
    if (action === "versions") {
      const current = items.find(item => item.id === ref);
      return { id: ref, hostVersion, offline, installed: current?.version, pinned: !!current?.versionPinned,
        versions: releasesFor(entries, ref) };
    }
    const selected = ref ? [lookup(items, ref, "plugin")] : items.filter(marketManaged);
    return { hostVersion, offline, plugins: selected.map(item => {
      const update = pluginUpdate(item, entries);
      return { id: item.id, installed: item.version, pinned: !!item.versionPinned,
        withdrawn: !!item.integrity && revokedSha256.includes(item.integrity),
        update: update?.version, integrity: update?.integrity, permissions: update?.permissions, changelog: update?.changelog };
    }) };
  }

  let roots: PluginInstallCandidate[];
  if (action === "upgrade") {
    const selected = ref ? [lookup(items, ref, "plugin")] : items;
    if (ref && selected[0].versionPinned) throw Error("Version pinned. Run plugin unpin first.");
    roots = availableUpdates(selected, entries);
    if (!roots.length && options.has("--plan")) throw Error("Plugin plan changed. Preview with --dry-run again.");
    if (!roots.length) return { dryRun: options.has("--dry-run"), offline: catalog?.offline, result: [], warnings: ["No compatible updates available."] };
  } else {
    roots = [local ?? marketTarget(ref, entries, config)];
  }

  const ids = new Set(roots.map(item => item.id));
  const plan = resolvePluginInstallPlan(roots, entries, items.filter(item => !ids.has(item.id)));
  if (plan.missing.length) throw Error("Missing or incompatible dependencies: " + plan.missing.join(", "));
  const current = local && items.find(item => item.id === local.id);
  if (current && local) {
    if (current.integrity || !current.module || current.module !== local.modulePath || current.runtime !== local.runtime) {
      throw Error("Another release uses this plugin ID. Choose a different ID or explicitly remove it first.");
    }
    Object.assign(current, pluginFromCandidate(local), { enabled: current.enabled !== false, browserGrant: undefined, applicationGrant: undefined });
  }
  config.plugins = applyPluginPlan(items, plan.items.filter(item => item.id !== current?.id));
  if (local && warnings.length) lookup(config.plugins, local.id, "plugin").enabled = false;
  const changed = new Set(plan.items.map(item => item.id));
  if (current) checkPluginRequirements(config.plugins, changed);

  // A caller can bind confirmation to the exact metadata reviewed in a previous process.
  const token = createHash("sha256").update(JSON.stringify([config.configRevision, plan.items])).digest("hex");
  if (options.has("--plan") && options.get("--plan") !== token) throw Error("Plugin plan changed. Preview with --dry-run again.");
  const request = pluginModules(plan.items);
  if (request.modules.length && !options.has("--dry-run")) await invoke("preparePluginModules", [request]);
  if (catalog?.offline) warnings.push("Using cached marketplace data.");
  return { ...await persist(config, options, saved => saved.plugins.filter(p => changed.has(p.id))), plan: token, warnings };
}
