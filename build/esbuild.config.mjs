import { cliSchemaPlugin } from "./cli-schema.mjs";
import { configureFeatures, features } from "./features.mjs";
import { buildTrayGlassAddon } from "./tray-glass.mjs";
import esbuild from "esbuild";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { builtinModules, createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const requireFromHere = createRequire(import.meta.url);

export const projectRoot = path.resolve(__dirname, "..");
export const packagesRoot = path.join(projectRoot, "packages");
export const cliRoot = path.join(packagesRoot, "cli");
export const coreRoot = path.join(packagesRoot, "core");
export const electronRoot = path.join(packagesRoot, "electron");
export const uiRoot = path.join(packagesRoot, "ui");
export const cliSourceRoot = path.join(cliRoot, "src");
export const coreSourceRoot = path.join(coreRoot, "src");
export const themePluginsRoot = path.join(coreSourceRoot, "plugins", "themes");
export const electronSourceRoot = path.join(electronRoot, "src");
export const uiSourceRoot = path.join(uiRoot, "src");
export const legacyDistDir = path.join(projectRoot, "dist");
export const cliDistDir = path.join(cliRoot, "dist");
export const coreDistDir = path.join(coreRoot, "dist");
export const electronDistDir = path.join(electronRoot, "dist");
export const uiDistDir = path.join(uiRoot, "dist");
export const distDir = electronDistDir;
export const cliMainOutDir = path.join(cliDistDir, "main");
export const coreMainOutDir = path.join(coreDistDir, "main");
export const electronMainOutDir = path.join(electronDistDir, "main");
export const mainOutDir = electronMainOutDir;
function sdkFile(...parts) {
  const root = path.dirname(requireFromHere.resolve("@the-next-ai/bot-gateway-sdk/package.json"));
  return path.join(root, ...parts);
}
export const electronBotGatewaySdkRootDir = path.join(electronMainOutDir, "bot-gateway-sdk");
export const electronBotGatewaySdkDistDir = path.join(electronBotGatewaySdkRootDir, "dist");
export const electronBotGatewaySdkBinDir = path.join(electronBotGatewaySdkRootDir, "bin");
export const electronBotGatewaySdkPackageOutput = path.join(electronBotGatewaySdkRootDir, "package.json");
export const electronBotGatewaySdkEntryOutput = path.join(electronBotGatewaySdkDistDir, "index.js");
export const electronBotGatewaySdkRunnerOutput = path.join(electronBotGatewaySdkBinDir, "bot-gateway-stdio.mjs");
export const rendererOutDir = path.join(uiDistDir, "renderer");
export const cliRendererOutDir = path.join(cliDistDir, "renderer");
export const coreRendererOutDir = path.join(coreDistDir, "renderer");
export const electronRendererOutDir = path.join(electronDistDir, "renderer");
export const runtimeRendererOutDirs = [cliRendererOutDir, coreRendererOutDir, electronRendererOutDir];
export const appAssetsDir = path.join(electronDistDir, "assets");
export const rendererAssetsDir = path.join(rendererOutDir, "assets");
export const bundledClaudeRuntimePluginIds = features.productApps ? ["claude-design", "claude-ship", "new-api-account"] : ["new-api-account"];
export const bundledClaudeRuntimePluginsInputDir = path.join(electronRoot, "bundled-plugins");
export const electronBundledRuntimePluginsDir = path.join(electronDistDir, "bundled-plugins");
export const appAssetsInput = path.join(electronRoot, "assets");
export const modelCatalogInput = path.join(coreRoot, "models.json");
export const cliModelCatalogOutput = path.join(cliDistDir, "models.json");
export const coreModelCatalogOutput = path.join(coreDistDir, "models.json");
export const electronModelCatalogOutput = path.join(electronDistDir, "models.json");
export const modelCatalogOutput = electronModelCatalogOutput;
export const rendererRoot = uiSourceRoot;
export const rendererHtmlInput = path.join(rendererRoot, "pages", "home", "index.html");
export const rendererHtmlOutput = path.join(rendererOutDir, "pages", "home", "index.html");
export const browserRendererHtmlInput = path.join(rendererRoot, "pages", "browser", "index.html");
export const browserRendererHtmlOutput = path.join(rendererOutDir, "pages", "browser", "index.html");
export const trayRendererHtmlInput = path.join(rendererRoot, "pages", "tray", "index.html");
export const trayRendererHtmlOutput = path.join(rendererOutDir, "pages", "tray", "index.html");
export const cssInput = path.join(rendererRoot, "styles", "globals.css");
export const cssOutput = path.join(rendererAssetsDir, "main.css");
export const webClientBridgeOutput = path.join(rendererAssetsDir, "web-client-bridge.js");
export const requestLogBodyWorkerOutput = path.join(rendererAssetsDir, "log-body.worker.js");
export const requestLogBodyWorkerInput = path.join(rendererRoot, "pages", "home", "shared", "log-body.worker.ts");
export const electronUndiciProxyAgentInput = path.join(coreSourceRoot, "proxy", "undici-proxy-agent.ts");
export const localAgentAuthProviderHookInput = path.join(coreSourceRoot, "gateway", "core-runtime", "local-agent-auth-provider-hook.ts");
export const upstreamHeaderSanitizerInput = path.join(coreSourceRoot, "gateway", "core-runtime", "upstream-header-sanitizer.ts");
const lightweightMcpBundleNames = ["browser-web-search-proxy-mcp.js", "fusion-vision-mcp.js", "fusion-tool-fallback-mcp.js", "media-tools-proxy-mcp.js"];
const lightweightMcpBundleMaxBytes = 128 * 1024;
const forbiddenLightweightMcpInputs = [
  { prefix: "packages/core/src/config/", reason: "config modules can pull in native storage side effects" },
  { prefix: "packages/core/src/storage/", reason: "native SQLite storage is not allowed in lightweight MCP subprocesses" },
  { prefix: "packages/electron/src/", reason: "Electron runtime modules are not allowed in lightweight MCP subprocesses" },
  { prefix: "packages/ui/src/", reason: "UI modules do not belong in stdio MCP subprocesses" },
  { prefix: "node_modules/electron/", reason: "Electron runtime modules are not allowed in lightweight MCP subprocesses" }
];
const forbiddenLightweightMcpExternalImports = new Set(["node:sqlite", "electron"]);

const nodeExternals = [
  "electron",
  ...builtinModules,
  ...builtinModules.map((moduleName) => `node:${moduleName}`)
];

export function cleanDist(target = "all") {
  // Partial builds share the renderer, but must leave other running hosts intact.
  const outputs = {
    all: [legacyDistDir, cliDistDir, coreDistDir, electronDistDir],
    electron: [cliDistDir, electronDistDir],
    cli: [cliDistDir],
    core: [coreDistDir],
    ui: []
  };
  for (const dir of outputs[target]) {
    rmSync(dir, { force: true, recursive: true });
  }
  rmSync(uiDistDir, { force: true, recursive: true });
  ensureDist();
}

export function ensureDist() {
  mkdirSync(cliMainOutDir, { recursive: true });
  mkdirSync(coreMainOutDir, { recursive: true });
  mkdirSync(electronMainOutDir, { recursive: true });
  mkdirSync(appAssetsDir, { recursive: true });
  mkdirSync(electronBundledRuntimePluginsDir, { recursive: true });
  mkdirSync(rendererAssetsDir, { recursive: true });
  for (const outputDir of runtimeRendererOutDirs) {
    mkdirSync(path.join(outputDir, "assets"), { recursive: true });
  }
  mkdirSync(path.dirname(rendererHtmlOutput), { recursive: true });
  mkdirSync(path.dirname(browserRendererHtmlOutput), { recursive: true });
  mkdirSync(path.dirname(trayRendererHtmlOutput), { recursive: true });
}

export function copyAppAssets() {
  ensureDist();
  if (existsSync(appAssetsInput)) {
    cpSync(appAssetsInput, appAssetsDir, { recursive: true });
  }
}

export function copyModelCatalog() {
  ensureDist();
  if (existsSync(modelCatalogInput)) {
    cpSync(modelCatalogInput, cliModelCatalogOutput);
    cpSync(modelCatalogInput, coreModelCatalogOutput);
    cpSync(modelCatalogInput, electronModelCatalogOutput);
  }
}

export function indexDesktopCatalog() {
  if (!existsSync(electronModelCatalogOutput)) return;
  execFileSync(process.execPath, [
    path.join(electronMainOutDir, "catalog-index-worker.js"), "--build", electronModelCatalogOutput
  ], { stdio: "inherit" });
}

export function copyRendererHtml() {
  cpSync(path.join(rendererRoot, "assets", "logo.png"), path.join(rendererAssetsDir, "miwu.png"));
  copyRendererPageHtml(rendererHtmlInput, rendererHtmlOutput, "home/main.js", {
    beforeModuleScriptTags: ['    <script src="../../assets/web-client-bridge.js"></script>']
  });
}

export function copyTrayRendererHtml() {
  copyRendererPageHtml(trayRendererHtmlInput, trayRendererHtmlOutput, "tray.js");
}

export function copyBrowserRendererHtml() {
  copyRendererPageHtml(browserRendererHtmlInput, browserRendererHtmlOutput, "browser.js");
}

export function copyBundledClaudeRuntimePlugins() {
  ensureDist();
  for (const pluginId of bundledClaudeRuntimePluginIds) {
    copyBundledClaudeRuntimePlugin(pluginId);
  }
}

export function syncUiRendererToRuntimeDists() {
  ensureDist();
  for (const outputDir of runtimeRendererOutDirs) {
    rmSync(outputDir, { force: true, recursive: true });
    if (existsSync(rendererOutDir)) {
      cpSync(rendererOutDir, outputDir, { recursive: true });
      if (outputDir === electronRendererOutDir && existsSync(rendererHtmlOutput)) {
        copyRendererPageHtml(rendererHtmlInput, path.join(outputDir, "pages/home/index.html"), "home/main.js", {
          desktop: true
        });
      }
    }
  }
}

function copyRendererPageHtml(input, output, scriptName, options = {}) {
  ensureDist();
  const source = readFileSync(input, "utf8");
  const styleTag = '    <link rel="stylesheet" href="../../assets/main.css" />';
  const scriptTag = options.desktop
    ? '    <script src="../../assets/desktop-entry.js"></script>'
    : `    <script type="module" src="../../assets/${scriptName}"></script>`;
  let html = source.includes('<script type="module" src="./main.tsx"></script>')
    ? source.replace('    <script type="module" src="./main.tsx"></script>', scriptTag)
    : source.replace("</body>", `${scriptTag}\n  </body>`);

  for (const extraScriptTag of options.beforeModuleScriptTags ?? []) {
    if (!hasScriptTag(html, extraScriptTag)) {
      html = html.replace(scriptTag, `${extraScriptTag}\n${scriptTag}`);
    }
  }

  if (!html.includes('href="../../assets/main.css"')) {
    html = html.replace("</head>", `${styleTag}\n  </head>`);
  }

  if (options.desktop) {
    html = html.replace("</head>", `  <link rel="modulepreload" href="../../assets/${scriptName}" />\n  </head>`);
  }
  writeFileSync(output, html, "utf8");
}

function copyBundledClaudeRuntimePlugin(pluginId) {
  const inputDir = path.join(bundledClaudeRuntimePluginsInputDir, pluginId);
  const outputDir = path.join(electronBundledRuntimePluginsDir, pluginId);
  const moduleInput = path.join(inputDir, "index.cjs");
  if (!existsSync(moduleInput)) {
    throw new Error(`Bundled Claude runtime plugin ${pluginId} is missing: ${moduleInput}`);
  }

  rmSync(outputDir, { force: true, recursive: true });
  mkdirSync(outputDir, { recursive: true });
  for (const fileName of ["index.cjs", "plugin.json", "README.md"]) {
    const input = path.join(inputDir, fileName);
    if (existsSync(input)) {
      cpSync(input, path.join(outputDir, fileName));
    }
  }
}

function hasScriptTag(html, scriptTag) {
  const sourceMatch = scriptTag.match(/\bsrc="([^"]+)"/);
  return sourceMatch ? html.includes(sourceMatch[1]) : html.includes(scriptTag);
}

function normalizeDuplicateShebangs(source) {
  const lines = source.split("\n");
  if (!lines[0]?.startsWith("#!")) {
    return source;
  }
  let index = 1;
  while (lines[index]?.startsWith("#!")) {
    index += 1;
  }
  return [lines[0], ...lines.slice(index)].join("\n");
}

function cloudDefines(mode) {
  const endpoint = mode === "production" ? process.env.MIWU_CLOUD_RELEASE_URL : undefined;
  if (endpoint) {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.origin !== endpoint.replace(/\/$/, "")) {
      throw new Error("MIWU_CLOUD_RELEASE_URL must be a bare HTTPS origin");
    }
    return { __MIWU_CLOUD_ORIGIN__: JSON.stringify(endpoint) };
  }
  return {};
}

// The desktop distribution and its installed CLI runtime already ship this
// sibling file. Keep undici out of the main and worker bundles until needed.
function desktopUndiciPlugin() {
  return {
    name: "desktop-undici",
    setup(build) {
      build.onResolve({ filter: /^undici$/ }, ({ importer, kind }) => {
        if (kind !== "require-call" || importer === electronUndiciProxyAgentInput) return;
        if (importer === path.join(coreSourceRoot, "proxy", "system-proxy-fetch.ts") ||
            importer === path.join(coreSourceRoot, "agents", "cdp-client.ts")) {
          return { path: "./undici-proxy-agent.js", external: true };
        }
      });
    }
  };
}

// Electron loads sibling CommonJS bundles directly from dist/main (also in
// app.asar). Keep the CLI and worker builds self-contained as before.
function desktopLazyModules() {
  return {
    name: "desktop-lazy-modules",
    setup(build) {
      build.onResolve({ filter: /^\.\/startup\.mjs$/ }, () => ({ path: "./startup.mjs", external: true }));
      const deferred = new Map([
        ["node-forge", "desktop-forge"],
        ["ajv", "desktop-ajv"],
        ["electron-updater", "desktop-updater"]
      ]);
      build.onResolve({ filter: /^(node-forge|ajv|electron-updater)$/ }, ({ kind, path }) =>
        kind === "require-call" ? { path: `./${deferred.get(path)}.js`, external: true } : undefined);
      // These imports have synchronous consumers. Defer loading the actual
      // implementation until a page is parsed or a Codex profile is written.
      const lazy = new Map([
        ["parse5", ["desktop-html", "parse"]],
        ["@miwu/core/agents/codex/cli-middleware-runtime", ["cli-middleware-runtime", "codexCliMiddlewareRuntimeScript"]]
      ]);
      build.onResolve({ filter: /^(parse5|@miwu\/core\/agents\/codex\/cli-middleware-runtime)$/ },
        ({ path }) => ({ path, namespace: "desktop-lazy" }));
      build.onLoad({ filter: /.*/, namespace: "desktop-lazy" }, ({ path }) => {
        const [file, method] = lazy.get(path);
        return { contents: `export function ${method}(...args) { return require("./${file}.js").${method}(...args); }` };
      });
      build.onResolve({ filter: /.*/, namespace: "desktop-lazy" }, ({ path }) => ({ path, external: true }));
    }
  };
}

export function createMainBuildOptions({ mode = "production", plugins = [] } = {}) {
  return {
    absWorkingDir: projectRoot,
    bundle: true,
    define: cloudDefines(mode),
    entryNames: "[name]",
    entryPoints: [
      path.join(electronSourceRoot, "main", "main.ts"),
      path.join(coreSourceRoot, "agents", "codex", "cli-middleware-runtime.ts"),
      { in: requireFromHere.resolve("ajv", { paths: [coreRoot] }), out: "desktop-ajv" },
      { in: requireFromHere.resolve("electron-updater", { paths: [electronRoot] }), out: "desktop-updater" },
      { in: requireFromHere.resolve("node-forge"), out: "desktop-forge" },
      { in: requireFromHere.resolve("parse5", { paths: [coreRoot] }), out: "desktop-html" },
      path.join(coreSourceRoot, "models", "catalog-index-worker.ts"),
      path.join(electronSourceRoot, "main", "browser-preload.ts"),
      path.join(coreSourceRoot, "mcp", "browser-web-search-proxy-mcp.ts"),
      path.join(coreSourceRoot, "mcp", "fusion-vision-mcp.ts"),
      path.join(coreSourceRoot, "mcp", "fusion-tool-fallback-mcp.ts"),
      path.join(coreSourceRoot, "mcp", "media-tools-proxy-mcp.ts"),
      path.join(coreSourceRoot, "mcp", "toolhub-mcp.ts"),
      path.join(coreSourceRoot, "observability", "request-log-worker.ts"),
      path.join(coreSourceRoot, "usage", "query-worker.ts"),
      path.join(coreSourceRoot, "routing", "route-script-worker.ts"),
      localAgentAuthProviderHookInput,
      upstreamHeaderSanitizerInput,
      electronUndiciProxyAgentInput,
      path.join(electronSourceRoot, "main", "preload.ts")
    ],
    external: nodeExternals,
    format: "cjs",
    legalComments: "none",
    logLevel: "info",
    metafile: true,
    minify: mode === "production",
    outdir: electronMainOutDir,
    loader: { ".sql": "text" },
    platform: "node",
    plugins: [desktopLazyModules(), packageAliasPlugin(), desktopUndiciPlugin(), ...plugins],
    sourcemap: mode !== "production",
    target: "node22"
  };
}

// Electron loads the bootstrap, preloads and workers as CommonJS. Only the
// two application stages use ESM splitting so they share stateful modules.
export function createDesktopBuildOptions(options = {}) {
  return {
    ...createMainBuildOptions(options),
    entryPoints: ["startup", "main-app"].map(name => path.join(electronSourceRoot, "main", name + ".ts")),
    format: "esm",
    splitting: true,
    outExtension: { ".js": ".mjs" },
    // The banner is outside esbuild's name resolution. Avoid introducing a
    // createRequire binding that can collide with imports in unminified chunks.
    banner: { js: `const require = process.getBuiltinModule("node:module").createRequire(import.meta.url);
const __dirname = import.meta.dirname, __filename = import.meta.filename;` }
  };
}

export function createCliBuildOptions({ mode = "production", plugins = [] } = {}) {
  return {
    absWorkingDir: projectRoot,
    bundle: true,
    define: cloudDefines(mode),
    entryNames: "[name]",
    entryPoints: [
      path.join(cliSourceRoot, "cli.ts"),
      path.join(coreSourceRoot, "mcp", "fusion-vision-mcp.ts"),
      path.join(coreSourceRoot, "mcp", "fusion-tool-fallback-mcp.ts"),
      path.join(coreSourceRoot, "mcp", "media-tools-proxy-mcp.ts"),
      path.join(coreSourceRoot, "mcp", "toolhub-mcp.ts"),
      path.join(coreSourceRoot, "observability", "request-log-worker.ts"),
      path.join(coreSourceRoot, "usage", "query-worker.ts"),
      path.join(coreSourceRoot, "routing", "route-script-worker.ts"),
      localAgentAuthProviderHookInput,
      upstreamHeaderSanitizerInput
    ],
    external: nodeExternals.filter((moduleName) => moduleName !== "electron"),
    format: "cjs",
    legalComments: "none",
    logLevel: "info",
    minify: mode === "production",
    outdir: cliMainOutDir,
    loader: { ".sql": "text" },
    platform: "node",
    plugins: [forbidCliElectronPlugin(), packageAliasPlugin(), cliSchemaPlugin(), ...plugins],
    sourcemap: mode !== "production",
    target: "node22"
  };
}

export function createCoreServerBuildOptions({ mode = "production", plugins = [] } = {}) {
  return {
    absWorkingDir: projectRoot,
    bundle: true,
    entryNames: "[name]",
    entryPoints: [
      path.join(coreSourceRoot, "entrypoints", "server.ts"),
      path.join(coreSourceRoot, "mcp", "fusion-vision-mcp.ts"),
      path.join(coreSourceRoot, "mcp", "fusion-tool-fallback-mcp.ts"),
      path.join(coreSourceRoot, "mcp", "media-tools-proxy-mcp.ts"),
      path.join(coreSourceRoot, "mcp", "toolhub-mcp.ts"),
      path.join(coreSourceRoot, "observability", "request-log-worker.ts"),
      path.join(coreSourceRoot, "routing", "route-script-worker.ts"),
      localAgentAuthProviderHookInput,
      upstreamHeaderSanitizerInput
    ],
    external: nodeExternals.filter((moduleName) => moduleName !== "electron"),
    format: "cjs",
    legalComments: "none",
    logLevel: "info",
    minify: mode === "production",
    outdir: coreMainOutDir,
    loader: { ".sql": "text" },
    platform: "node",
    plugins: [forbidCliElectronPlugin(), packageAliasPlugin(), ...plugins],
    sourcemap: mode !== "production",
    target: "node22"
  };
}

export function createRendererBuildOptions(options = {}) {
  // Both the HTML and ESM files must resolve ../../assets from two levels deep
  // for file:// windows and the web server to share the same build.
  return {
    ...rendererOptions(options),
    outdir: rendererAssetsDir,
    entryNames: "home/[name]",
    chunkNames: "home/[name]-[hash]",
    splitting: true
  };
}

function rendererOptions({ mode = "production", plugins = [] } = {}) {
  return {
    absWorkingDir: projectRoot,
    assetNames: "assets/[name]-[hash]",
    bundle: true,
    charset: "utf8",
    define: {
      "process.env.NODE_ENV": JSON.stringify(mode)
    },
    entryPoints: [path.join(rendererRoot, "pages", "home", "main.tsx")],
    format: "esm",
    jsx: "automatic",
    legalComments: "none",
    loader: {
      ".gif": "file",
      ".ico": "file",
      ".jpg": "file",
      ".jpeg": "file",
      ".png": "file",
      ".svg": "file",
      ".webp": "file"
    },
    logLevel: "info",
    minify: mode === "production",
    platform: "browser",
    plugins: [rendererAliasPlugin(), packageAliasPlugin(), ...plugins],
    publicPath: "../../assets",
    sourcemap: mode !== "production",
    target: "chrome120"
  };
}

export function createTrayRendererBuildOptions({ mode = "production", plugins = [] } = {}) {
  return {
    ...rendererOptions({ mode, plugins }),
    entryPoints: [path.join(rendererRoot, "pages", "tray", "main.tsx")],
    outfile: path.join(rendererAssetsDir, "tray.js")
  };
}

export function createBrowserRendererBuildOptions({ mode = "production", plugins = [] } = {}) {
  return {
    ...rendererOptions({ mode, plugins }),
    entryPoints: [path.join(rendererRoot, "pages", "browser", "main.tsx")],
    outfile: path.join(rendererAssetsDir, "browser.js")
  };
}

export function createWebClientBridgeBuildOptions({ mode = "production", plugins = [] } = {}) {
  return {
    absWorkingDir: projectRoot,
    bundle: true,
    entryPoints: ["web-client-bridge", "desktop-entry"].map(name => path.join(uiSourceRoot, name + ".ts")),
    format: "iife",
    legalComments: "none",
    logLevel: "info",
    minify: mode === "production",
    outdir: rendererAssetsDir,
    platform: "browser",
    plugins: [packageAliasPlugin(), ...plugins],
    sourcemap: mode !== "production",
    target: "chrome120"
  };
}

export function createRequestLogBodyWorkerBuildOptions({ mode = "production", plugins = [] } = {}) {
  return {
    absWorkingDir: projectRoot,
    bundle: true,
    define: {
      "process.env.NODE_ENV": JSON.stringify(mode)
    },
    entryPoints: [requestLogBodyWorkerInput],
    format: "esm",
    legalComments: "none",
    logLevel: "info",
    minify: mode === "production",
    outfile: requestLogBodyWorkerOutput,
    platform: "browser",
    plugins: [rendererAliasPlugin(), packageAliasPlugin(), ...plugins],
    sourcemap: mode !== "production",
    target: "chrome120"
  };
}

export function createBotGatewaySdkBuildOptions({ mode = "production", plugins = [] } = {}) {
  return {
    absWorkingDir: projectRoot,
    bundle: true,
    entryPoints: [sdkFile("dist", "index.js")],
    external: [
      ...builtinModules,
      ...builtinModules.map((moduleName) => `node:${moduleName}`)
    ],
    format: "esm",
    legalComments: "none",
    logLevel: "info",
    minify: mode === "production",
    outfile: electronBotGatewaySdkEntryOutput,
    platform: "node",
    plugins,
    sourcemap: mode !== "production",
    target: "node22"
  };
}

export function watchPlugin(name, onEnd) {
  return {
    name: `${name}-watch`,
    setup(build) {
      build.onEnd((result) => {
        if (result.errors.length === 0) {
          onEnd(name);
        }
      });
    }
  };
}

export async function buildMain(options = {}) {
  buildTrayGlassAddon();
  const [mainBuildResult] = await Promise.all([
    esbuild.build(createMainBuildOptions(options)),
    esbuild.build(createDesktopBuildOptions(options)),
    buildBotGatewaySdkRuntime(options),
    buildCoreServer(options),
    buildCli(options)
  ]);
  copyCliRuntimeToElectronDist();
  indexDesktopCatalog();
  validateLightweightMcpBundles(mainBuildResult.metafile);
}

export async function buildBotGatewaySdkRuntime(options = {}) {
  if (!features.agentClaw) return;
  mkdirSync(electronBotGatewaySdkDistDir, { recursive: true });
  mkdirSync(electronBotGatewaySdkBinDir, { recursive: true });
  await esbuild.build(createBotGatewaySdkBuildOptions(options));
  writeFileSync(
    electronBotGatewaySdkPackageOutput,
    `${JSON.stringify({ private: true, type: "module" }, null, 2)}\n`,
    "utf8"
  );
  writeFileSync(
    electronBotGatewaySdkRunnerOutput,
    normalizeDuplicateShebangs(readFileSync(sdkFile("bin", "bot-gateway-stdio.mjs"), "utf8")),
    "utf8"
  );
  chmodSync(electronBotGatewaySdkRunnerOutput, 0o755);
  for (const dir of [cliMainOutDir, coreMainOutDir]) {
    cpSync(electronBotGatewaySdkRootDir, path.join(dir, "bot-gateway-sdk"), { recursive: true });
  }
}

export async function buildCli(options = {}) {
  await esbuild.build(createCliBuildOptions(options));
}

export async function buildCoreServer(options = {}) {
  await esbuild.build(createCoreServerBuildOptions(options));
}

export async function buildRenderer(options = {}) {
  await esbuild.build(createRendererBuildOptions(options));
}

export async function buildTrayRenderer(options = {}) {
  await esbuild.build(createTrayRendererBuildOptions(options));
}

export async function buildBrowserRenderer(options = {}) {
  await esbuild.build(createBrowserRendererBuildOptions(options));
}

export async function buildWebClientBridge(options = {}) {
  await esbuild.build(createWebClientBridgeBuildOptions(options));
}

export async function buildRequestLogBodyWorker(options = {}) {
  await esbuild.build(createRequestLogBodyWorkerBuildOptions(options));
}

export function copyCliRuntimeToElectronDist() {
  ensureDist();
  const cliRuntime = path.join(cliMainOutDir, "cli.js");
  if (existsSync(cliRuntime)) {
    cpSync(cliRuntime, path.join(electronMainOutDir, "cli.js"));
  }
}

export async function buildStyles({ minify = false } = {}) {
  ensureDist();
  const pluginStyles = path.join(rendererAssetsDir, "theme-plugins");
  mkdirSync(pluginStyles, { recursive: true });
  for (const entry of readdirSync(themePluginsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const stylesheet = entry.name + ".css";
    cpSync(path.join(themePluginsRoot, entry.name, stylesheet), path.join(pluginStyles, stylesheet));
  }
  const args = ["-i", cssInput, "-o", cssOutput];
  if (minify) {
    args.push("--minify");
  }
  await runCommand(binPath("tailwindcss"), args);
}

export function binPath(name) {
  const extension = process.platform === "win32" ? ".cmd" : "";
  return path.join(projectRoot, "node_modules", ".bin", `${name}${extension}`);
}

export function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      stdio: "inherit",
      shell: process.platform === "win32",
      ...options
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${path.basename(command)} exited with code ${code}`));
    });
  });
}

function rendererAliasPlugin() {
  return {
    name: "renderer-alias",
    setup(build) {
      build.onResolve({ filter: /^@\// }, (args) => {
        return { path: resolveRendererImport(args.path.slice(2)) };
      });
    }
  };
}

function packageAliasPlugin() {
  return {
    name: "miwu-package-alias",
    setup(build) {
      configureFeatures(build);
      build.onResolve({ filter: /^@miwu\/cli\// }, (args) => {
        return { path: resolvePackageImport(cliSourceRoot, args.path.slice("@miwu/cli/".length)) };
      });
      build.onResolve({ filter: /^@miwu\/core\// }, (args) => {
        return { path: resolvePackageImport(coreSourceRoot, args.path.slice("@miwu/core/".length)) };
      });
      build.onResolve({ filter: /^@miwu\/electron\// }, (args) => {
        return { path: resolvePackageImport(electronSourceRoot, args.path.slice("@miwu/electron/".length)) };
      });
      build.onResolve({ filter: /^@miwu\/ui\// }, (args) => {
        return { path: resolvePackageImport(uiSourceRoot, args.path.slice("@miwu/ui/".length)) };
      });
    }
  };
}

function forbidCliElectronPlugin() {
  return {
    name: "forbid-cli-electron",
    setup(build) {
      build.onResolve({ filter: /^electron$/ }, () => {
        return {
          errors: [
            {
              text: "CLI bundle must not import electron. Move the dependency behind a desktop-only boundary."
            }
          ]
        };
      });
    }
  };
}

function validateLightweightMcpBundles(metafile) {
  if (!metafile) {
    return;
  }

  const outputsByName = new Map(
    Object.entries(metafile.outputs).map(([outputPath, output]) => [path.basename(outputPath), { output, outputPath }])
  );

  for (const bundleName of lightweightMcpBundleNames) {
    const entry = outputsByName.get(bundleName);
    if (!entry) {
      continue;
    }

    const violations = [];
    if (entry.output.bytes > lightweightMcpBundleMaxBytes) {
      violations.push(`bundle size ${entry.output.bytes} bytes exceeds ${lightweightMcpBundleMaxBytes} bytes`);
    }

    for (const inputPath of Object.keys(entry.output.inputs ?? {})) {
      const normalizedInput = normalizeBuildPath(inputPath);
      for (const rule of forbiddenLightweightMcpInputs) {
        if (normalizedInput.startsWith(rule.prefix)) {
          violations.push(`${normalizedInput} (${rule.reason})`);
        }
      }
    }

    for (const imported of entry.output.imports ?? []) {
      if (imported.external && forbiddenLightweightMcpExternalImports.has(imported.path)) {
        violations.push(`${imported.path} (external native/runtime dependency is not allowed)`);
      }
    }

    if (violations.length > 0) {
      throw new Error([
        `Lightweight MCP bundle ${bundleName} crossed its dependency boundary.`,
        ...violations.map((violation) => `- ${violation}`)
      ].join("\n"));
    }
  }
}

function normalizeBuildPath(value) {
  return value.split(path.sep).join("/");
}

function resolveRendererImport(importPath) {
  return resolvePackageImport(rendererRoot, importPath);
}

function resolvePackageImport(rootDir, importPath) {
  const packageBasePath = path.resolve(rootDir, importPath);
  const candidates = [
    packageBasePath,
    // NodeNext dynamic imports name the emitted .js file.
    ...(packageBasePath.endsWith(".js") ? [packageBasePath.slice(0, -3) + ".ts"] : []),
    `${packageBasePath}.tsx`,
    `${packageBasePath}.ts`,
    `${packageBasePath}.jsx`,
    `${packageBasePath}.js`,
    `${packageBasePath}.json`,
    `${packageBasePath}.css`,
    path.join(packageBasePath, "index.tsx"),
    path.join(packageBasePath, "index.ts"),
    path.join(packageBasePath, "index.jsx"),
    path.join(packageBasePath, "index.js")
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }

  return packageBasePath;
}
