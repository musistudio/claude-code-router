import { assertPluginEngine, localRelease } from "@miwu/core/plugins/versions";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { GATEWAY_PLUGIN_SURFACE_IDS, knownGatewayPluginDefaultPermissions, type GatewayPluginConfig } from "@miwu/core/contracts/app";
import type { PluginInstallCandidate } from "@miwu/core/plugins/install";
import { verifiedModule } from "@miwu/core/plugins/service";
import { normalizePluginPermission, normalizePluginSurface } from "@miwu/core/web/management-server";
import { parseCommand } from "./command-spec";
import { isObject, readObject } from "./inputs";
import { invoke } from "./management-client";
import { starterSuite } from "./plugin-test";
import { debugExample, pluginTemplates } from "./plugin-guide";

const idPattern = /^[a-z0-9][a-z0-9._-]*$/;

export function pluginDirectory(ref: string) {
  if (/^~[\\/]/.test(ref)) return path.resolve(homedir(), ref.slice(2));
  if (path.isAbsolute(ref) || ref === "." || ref === ".." || /[\\/]/.test(ref)) return path.resolve(ref);
}

export function initPlugin(args: string[], command: string) {
  const { values: [target], options } = parseCommand("plugin init", args);
  const directory = pluginDirectory(target) ?? path.resolve(target);
  const id = options.get("--id") ?? path.basename(directory).toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
  if (!idPattern.test(id)) throw new Error("Use --id starting with a lowercase letter or digit, followed by a-z, digits, '.', '_' or '-'.");
  const template = options.get("--template") ?? "route";
  if (!pluginTemplates.includes(template)) throw new Error("Use --template route, app, transform, browser or page.");
  const app = template === "app";
  const browser = template === "browser";
  const page = template === "page";
  const entry = app ? "index.mjs" : "index.cjs";
  const manifest = {
    id, name: id, version: "1.0.0", module: "./" + entry,
    ...(app ? { runtime: "application-v1" } : {}),
    permissions: ["trusted-code", ...page ? ["pages"] : app ? ["apps", "http-backends"] : browser ? ["provider-account-connectors", "browser"] : [template === "route" ? "gateway-routes" : "gateway-request-transforms"]],
    surfaces: { apps: app || page, gateway: !page && !app && !browser, provider: browser }
  };
  const route = "/plugins/" + id + "/health";
  const source = app ? [
    "export default async function handle(request, { app }) {",
    '  return { type: "json", body: JSON.stringify({ id: app.id, method: request.method, path: request.path }) };',
    "}"
  ] : [
    "module.exports = {",
    "  async setup(ctx) {",
    '    ctx.logger.info("starting", ctx.pluginId);',
    ...page ? [
      '    let count = 0;',
      '    const view = () => ({ id: "main", name: ctx.pluginId, layout: "dashboard",',
      '      actions: [{ id: "add", label: "Add", icon: "plus" }],',
      '      blocks: [{ type: "metrics", items: [{ label: "Count", value: count }] }]',
      '    });',
      '    const update = ctx.registerPage(view(), ({ actionId }) => {',
      '      if (actionId === "add") { count += 1; update(view()); }',
      '    });'
    ] : browser ? [
      "    ctx.registerProviderAccountConnector({",
      '      id: "balance",',
      "      async resolve({ browser, connector }) {",
      "        const url = connector.options?.url ?? ctx.pluginConfig?.url;",
      '        if (!url) throw Error("Set connector.options.url or use --browser fixture.");',
      '        const session = connector.options?.session ?? "plugin";',
      "        const page = await browser.open({ url, session, background: true });",
      "        try {",
      '          await page.waitForSelector("#balance");',
      '          const { balance, unit } = await page.read({ balance: "#balance", unit: "#unit" });',
      "          const remaining = Number(balance);",
      '          if (!balance.trim() || !Number.isFinite(remaining)) throw Error("Expected numeric balance.");',
      '          return [{ id: "balance", kind: "balance", label: "Balance", unit, remaining }];',
      "        } finally { await page.close(); }",
      "      }",
      "    });"
    ] : template === "route" ? [
      "    ctx.registerGatewayRoute({",
      '      id: "health", auth: "gateway", method: "GET", path: "' + route + '",',
      "      handler(req, res, { sendJson }) {",
      '        sendJson(res, 200, { ok: true, plugin: ctx.pluginId, message: ctx.pluginConfig?.message ?? "hello" });',
      "      }",
      "    });"
    ] : [
      "    ctx.registerGatewayRequestTransform({",
      '      id: "tag",',
      "      transform(input) {",
      '        if (input.path === "/v1/messages") return { body: { ...input.body, metadata: { ...input.body?.metadata, source: ctx.pluginId } } };',
      "      }",
      "    });"
    ],
    "  },",
    '  async stop({ reason }) { console.info("stopped", reason); }',
    "};"
  ];
  const debug = debugExample(template, ".", id);
  const files = {
    "plugin.json": JSON.stringify(manifest, null, 2),
    "plugin.test.json": JSON.stringify(starterSuite(template, id), null, 2),
    [entry]: source.join("\n"),
    "README.md": [
      "# " + id, "", "Run from this directory. Review the code and permissions before using --confirm.",
      "", "    " + command + (browser ? " help plugin browser" : " help plugin develop"), "    " + command + " plugin check .",
      "    " + command + " plugin test . --confirm", "    " + command + " plugin sdk --types > miwu.d.ts",
      "    " + command + " " + debug.join(" "), "    " + command + " plugin install . --dry-run",
      "    " + command + " plugin install . --confirm", "    " + command + " plugin status " + id, "",
      ...browser ? ["Open miwu Desktop for fixture debugging. Adapt #balance and #unit to your page before installation.",
        "Grant exact origins in Plugin Settings or via plugin grant-browser. Use connector.options.url for the dashboard URL.", ""] : [],
      "The installation points to this directory. Keep it in place. Debug uses temporary data and executes trusted code."
    ].join("\n")
  };
  const dryRun = options.has("--dry-run");
  if (existsSync(directory) && (!statSync(directory).isDirectory() || readdirSync(directory).length)) {
    throw new Error("Choose a new or empty directory. Existing files are never overwritten.");
  }
  if (!dryRun) {
    mkdirSync(directory, { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(path.join(directory, file), text + "\n", { flag: "wx" });
  }
  return { dryRun, directory, template, manifest, files: Object.keys(files), debug: debugExample(template, directory, id) };
}

// The desktop accepts legacy aliases and ignores unrecognized metadata.
// For local development, surface errors before a manifest can silently fall back.
function validateNames(value: unknown, kind: "permissions" | "surfaces") {
  if (value === undefined) return;
  const names = isObject(value) ? Object.keys(value) : Array.isArray(value) ? value : [value];
  const normalize = kind === "permissions" ? normalizePluginPermission : normalizePluginSurface;
  for (const name of names) {
    if (typeof name === "string" && /^(all|\*)$/i.test(name) && (isObject(value) || kind === "surfaces")) continue;
    if (!normalize(name)) throw new Error("Unknown plugin " + kind + " entry. See help plugin permissions.");
  }
  if (isObject(value) && Object.values(value).some(enabled => typeof enabled !== "boolean")) {
    throw new Error("Use boolean flags in the " + kind + " object.");
  }
}

export async function localPlugin(directory: string) {
  if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) throw new Error("Plugin directory not found: " + directory);
  const manifestFile = ["plugin.json", "miwu-plugin.json", ".miwu-plugin/plugin.json", ".codex-plugin/plugin.json"]
    .map(file => path.join(directory, file)).find(file => existsSync(file));
  const packageFile = path.join(directory, "package.json");
  function metadata(file: string) {
    try { return readObject("@" + file); }
    catch { throw new Error("Expected a valid JSON object in " + file); }
  }
  const manifest = manifestFile ? metadata(manifestFile) : {};
  const pkg = existsSync(packageFile) ? metadata(packageFile) : {};
  for (const source of [manifest, manifest.miwu, manifest.miwuPlugin, pkg.miwu, pkg.miwuPlugin]) {
    if (!isObject(source)) continue;
    validateNames(source.permissions, "permissions");
    validateNames(source.surfaces ?? source.surface, "surfaces");
  }
  const candidate = await invoke("selectPluginDirectory", [directory]) as PluginInstallCandidate;
  if (!candidate.modulePath && !candidate.apps?.length && !candidate.pages?.length) throw new Error("No plugin entry. Set module in plugin.json or main in package.json.");
  if (manifest.id !== undefined && manifest.id !== candidate.id) throw new Error("Use a normalized plugin id. Expected " + candidate.id + ".");
  Object.assign(candidate, localRelease(manifest, pkg));
  if (candidate.modulePath) {
    if (!statSync(candidate.modulePath, { throwIfNoEntry: false })?.isFile()) throw new Error("Plugin module not found: " + candidate.modulePath);
    const relative = path.relative(realpathSync(directory), realpathSync(candidate.modulePath));
    if (relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw new Error("Keep the plugin module inside the selected directory.");
  }
  return candidate;
}

export function checkPlugin(plugin: GatewayPluginConfig, allowLegacy = false) {
  assertPluginEngine(plugin.engines);
  const { id, permissions = knownGatewayPluginDefaultPermissions(id) ?? [], runtime, surfaces } = plugin;
  const warnings: string[] = [];
  if (GATEWAY_PLUGIN_SURFACE_IDS.every(key => surfaces?.[key] === false)) throw new Error("Enable at least one plugin surface.");
  if (runtime === "application-v1") {
    const required = ["trusted-code", "apps", "http-backends"];
    if (!plugin.module || surfaces?.apps === false || !required.every(key => permissions.some(p => p === key)) ||
        permissions.some(key => !required.includes(key) && key !== "sqlite-store" && key !== "browser" && key !== "pages")) {
      throw new Error("application-v1 needs a module, apps surface and trusted-code, apps, http-backends permissions. Optional permissions include sqlite-store, browser and pages.");
    }
  }
  if (plugin.apps?.length && surfaces?.apps !== false && !permissions.includes("apps")) throw new Error("Declare the apps permission.");
  if (plugin.pages?.length && !permissions.includes("pages")) throw new Error("Declare the pages permission.");
  if (!plugin.module && !plugin.apps?.length && !plugin.pages?.length && !plugin.coreGateway) throw new Error("Missing plugin entry.");
  const file = plugin.module && verifiedModule(plugin.module, plugin.integrity);
  if (file) {
    if (!permissions.includes("trusted-code")) {
      if (!allowLegacy || plugin.permissions) throw new Error("Declare trusted-code in permissions to run a JavaScript module.");
      warnings.push("Missing permissions. Installed disabled. Declare trusted-code and the required permissions before enabling.");
    }
    const result = spawnSync(process.execPath, ["--check", file], {
      env: { ELECTRON_RUN_AS_NODE: "1", SystemRoot: process.env.SystemRoot }, windowsHide: true, encoding: "utf8", timeout: 10000
    });
    if (result.status !== 0) {
      const line = result.stderr?.match(/:(\d+)\r?\n/)?.[1];
      const error = result.stderr?.match(/SyntaxError: [^\r\n]+/)?.[0] ?? result.error?.message ?? "Check the module format.";
      throw new Error("Syntax check failed for " + file + (line ? ":" + line : "") + ". " + error);
    }
  }
  return { warnings, file };
}
