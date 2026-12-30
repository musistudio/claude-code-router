import { scheduledLogins } from "@miwu/core/contracts/account-pools";
import { assertPluginEngine } from "./versions";
import { createPageRegistry, type RegisterPage } from "./pages";
import type { PluginPageActionRequest } from "../contracts/plugin-page";
import { browserClient, type PluginBrowser } from "@miwu/core/contracts/plugin-browser";
import { createPluginBrowser } from "./browser";
import { startApplication } from "./application";
import { assertPublishedDigest, normalizeSha256Integrity, verifySha256 } from "./marketplace";
import { mkdirSync, readFileSync } from "node:fs";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  type AppConfig,
  type GatewayPluginAppConfig,
  type GatewayPluginPage,
  type RegisteredPluginPage,
  type GatewayPluginConfig,
  type GatewayPluginPermission,
  type GatewayPluginSurface,
  type GatewayProviderConfig,
  type InstalledBrowserApp,
  type ProviderAccountMeter,
  type ProviderAccountPluginConnectorConfig,
  type ProviderAccountSnapshot,
  type RequestRouteTraceChange,
  CLAUDE_DESIGN_PLUGIN_ID,
  CLAUDE_SHIP_PLUGIN_ID,
  GATEWAY_PLUGIN_PERMISSION_IDS,
  knownGatewayPluginDefaultPermissions,
  knownGatewayPluginDefaultSurfaces
} from "@miwu/core/contracts/app";
import { backendService, type RegisteredHttpBackend, type SqliteStore, type SqliteStoreOptions } from "@miwu/core/plugins/backend-service";
import { configuredScheduler, schedulerId } from "@miwu/core/contracts/account-scheduler";
import { AccountScheduler } from "./built-ins/account-scheduler";
import { openRouterDiscountProviderRouterTransform } from "@miwu/core/plugins/built-ins/openrouter-discount-provider-router";
import { CONFIGDIR, DATADIR } from "@miwu/core/config/constants";
import { isDesktopAppRuntime } from "@miwu/core/runtime/desktop-app";
import type { ProviderAccountWebContentFetchRequest } from "@miwu/core/providers/account-webcontent";

type MaybePromise<T> = T | Promise<T>;
type PluginLogger = {
  debug: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
};

export type GatewayPluginRouteHandler = (
  request: IncomingMessage,
  response: ServerResponse,
  context: GatewayPluginRouteContext
) => MaybePromise<void>;

export type GatewayPluginRouteRegistration = {
  auth?: "gateway" | "none";
  handler: GatewayPluginRouteHandler;
  id?: string;
  method?: string;
  methods?: string[];
  path?: string;
  pathPrefix?: string;
};

export type GatewayPluginHttpBackendRegistration = {
  handler: GatewayPluginRouteHandler;
  host?: string;
  id?: string;
  port?: number;
};

export type GatewayPluginProviderAccountRequest = {
  browser?: PluginBrowser;
  config: AppConfig;
  connector: ProviderAccountPluginConnectorConfig;
  fetchProviderAccountJson: (request: GatewayPluginProviderAccountJsonFetchRequest) => Promise<unknown>;
  now: string;
  provider: GatewayProviderConfig;
};

export type GatewayPluginProviderAccountJsonFetchRequest = Omit<ProviderAccountWebContentFetchRequest, "provider"> & {
  provider?: GatewayProviderConfig;
};

export type GatewayPluginProviderAccountConnector = {
  id: string;
  resolve: (request: GatewayPluginProviderAccountRequest) => MaybePromise<ProviderAccountMeter[] | ProviderAccountSnapshot | undefined>;
};

export type GatewayPluginRequestTransformInput = {
  body?: Record<string, unknown>;
  headers: Record<string, string>;
  method: string;
  path: string;
  requestId: string;
  routedModel?: string;
  sessionId?: string;
  tokenCount?: number;
  url: string;
};

export type GatewayPluginRequestTransformResult = {
  body?: Record<string, unknown>;
  headers?: Record<string, string | number | boolean | null | undefined>;
  responseHeaders?: Record<string, string | number | boolean | null | undefined>;
  routedModel?: string;
};

export type GatewayPluginRequestTransformContext = Pick<
  GatewayPluginContext,
  "config" | "logger" | "openSqliteStore" | "paths" | "permissions" | "pluginConfig" | "pluginId"
>;

export type GatewayPluginRequestTransformHandler = (
  input: GatewayPluginRequestTransformInput,
  context: GatewayPluginRequestTransformContext
) => MaybePromise<GatewayPluginRequestTransformResult | null | undefined | false>;

export type GatewayPluginRequestTransformRegistration = {
  id?: string;
  transform: GatewayPluginRequestTransformHandler;
};

export type GatewayPluginRequestTransformApplied = {
  changes: RequestRouteTraceChange[];
  id: string;
  pluginId: string;
  responseHeaders: Record<string, string>;
};

export type GatewayPluginRequestTransformOutput = {
  applied: GatewayPluginRequestTransformApplied[];
  body?: Record<string, unknown>;
  headers: Record<string, string>;
  responseHeaders: Record<string, string>;
  routedModel?: string;
};

export type GatewayPluginStopReason = "disabled" | "reload" | "stop";

export type GatewayPluginStopEvent = {
  reason: GatewayPluginStopReason;
};

type GatewayPluginStopHandler = (event?: GatewayPluginStopEvent) => MaybePromise<void>;

export type GatewayPluginRegistration = {
  apps?: GatewayPluginAppConfig[];
  pages?: GatewayPluginPage[];
  coreGateway?: {
    config?: Record<string, unknown>;
    plugins?: unknown[];
    providerPlugins?: unknown[];
    virtualModelProfiles?: unknown[];
  };
  gatewayRoutes?: GatewayPluginRouteRegistration[];
  gatewayRequestTransforms?: GatewayPluginRequestTransformRegistration[];
  onStop?: GatewayPluginStopHandler;
  providerAccountConnectors?: GatewayPluginProviderAccountConnector[];
  stop?: GatewayPluginStopHandler;
  virtualModelProfiles?: unknown[];
};

export type GatewayPluginContext = {
  browser: PluginBrowser;
  config: AppConfig;
  logger: PluginLogger;
  paths: {
    configDir: string;
    dataDir: string;
    pluginDataDir: string;
  };
  pluginConfig: unknown;
  pluginId: string;
  permissions: GatewayPluginPermission[];
  openSqliteStore: (options?: PluginSqliteStoreOptions) => Promise<PluginSqliteStore>;
  registerCoreGatewayPlugin: (plugin: unknown) => void;
  registerCoreGatewayProviderPlugin: (providerPlugin: unknown) => void;
  registerCoreGatewayVirtualModelProfile: (profile: unknown) => void;
  registerApp: (app: GatewayPluginAppConfig) => void;
  registerPage: RegisterPage;
  registerGatewayRoute: (route: GatewayPluginRouteRegistration) => void;
  registerGatewayRequestTransform: (transform: GatewayPluginRequestTransformRegistration) => void;
  registerHttpBackend: (backend: GatewayPluginHttpBackendRegistration) => Promise<RegisteredHttpBackend>;
  registerProviderAccountConnector: (connector: GatewayPluginProviderAccountConnector) => void;
};

export type GatewayPluginRouteContext = Pick<
  GatewayPluginContext,
  "config" | "logger" | "openSqliteStore" | "paths" | "permissions" | "pluginConfig" | "pluginId"
> & {
  readBody: (request: IncomingMessage) => Promise<Buffer>;
  readJson: (request: IncomingMessage) => Promise<unknown>;
  sendJson: (response: ServerResponse, statusCode: number, body: unknown) => void;
};

export type PluginSqliteStoreOptions = SqliteStoreOptions;
export type PluginSqliteStore = SqliteStore;

export type GatewayPluginRouteMatch = RegisteredGatewayRoute;

type RegisteredGatewayRoute = Required<Pick<GatewayPluginRouteRegistration, "handler" | "id">> & {
  auth: "gateway" | "none";
  methods?: string[];
  path?: string;
  pathPrefix?: string;
  pluginId: string;
};

type RegisteredGatewayRequestTransform = Required<Pick<GatewayPluginRequestTransformRegistration, "id" | "transform">> & {
  pluginId: string;
};

type LoadedPlugin = {
  activate?: (context: GatewayPluginContext) => MaybePromise<GatewayPluginRegistration | void>;
  setup?: (context: GatewayPluginContext) => MaybePromise<GatewayPluginRegistration | void>;
  stop?: GatewayPluginStopHandler;
};

type StopHook = {
  pluginId: string;
  stop: GatewayPluginStopHandler;
};

type PluginPermissionAccess = {
  explicit: boolean;
  permissions: Set<GatewayPluginPermission>;
  pluginId: string;
};

type PluginServiceStateSnapshot = {
  apps: InstalledBrowserApp[];
  coreGatewayConfig: Record<string, unknown>;
  coreGatewayPlugins: unknown[];
  coreProviderPlugins: unknown[];
  gatewayRequestTransforms: RegisteredGatewayRequestTransform[];
  gatewayRoutes: RegisteredGatewayRoute[];
  providerAccountConnectors: Map<string, GatewayPluginProviderAccountConnector>;
  resourceOwnerIds: Set<string>;
  stopHooks: StopHook[];
  virtualModelProfiles: unknown[];
};

const requireFromHere = createRequire(__filename);

class GatewayPluginService {
  private browsers = new Map<string, PluginBrowser>();
  private readonly states = new Map<string, "disabled" | "unavailable" | "starting" | "loaded" | "failed">();

  // Expose only registration metadata. App URLs can contain local session tokens.
  async loginBrowser(id: string, url: string) {
    const browser = this.browsers.get(id);
    if (!browser || this.states.get(id) !== "loaded") {
      throw Error("Start the Desktop gateway and grant browser access to the installed plugin first.");
    }
    const page = await browser.open({ url, session: "plugin" });
    try {
      await page.login();
      return { id, handoff: "completed" };
    } finally {
      await page.close();
    }
  }

  private readonly pages = new Map<string, ReturnType<typeof createPageRegistry>>();

  getPages(): RegisteredPluginPage[] {
    return [...this.pages.values()].flatMap(registry => registry.snapshot());
  }

  async invokePageAction(request: PluginPageActionRequest): Promise<GatewayPluginPage> {
    const registry = this.pages.get(request?.pluginId);
    if (!registry || this.states.get(request.pluginId) !== "loaded") {
      throw Error("Plugin page action unavailable");
    }
    const page = await registry.invoke(request);
    if (registry !== this.pages.get(request.pluginId)) throw Error("Plugin was unloaded");
    return page;
  }

  getStatus() {
    return Array.from(this.states, ([id, state]) => ({
      id, state,
      ...(this.browsers.has(id) ? { browser: true } : {}),
      apps: this.apps.filter(app => app.pluginId === id).map(app => app.id),
      ...(this.pages.get(id)?.pages.size ? { pages: [...this.pages.get(id)!.pages.keys()] } : {}),
      routes: this.gatewayRoutes.filter(route => route.pluginId === id)
        .map(({ id, methods, auth, path, pathPrefix }) => ({ id, methods, auth, path, pathPrefix })),
      transforms: this.gatewayRequestTransforms.filter(item => item.pluginId === id).map(item => item.id)
    }));
  }

  private config?: AppConfig;
  private coreGatewayConfig: Record<string, unknown> = {};
  private coreGatewayPlugins: unknown[] = [];
  private coreProviderPlugins: unknown[] = [];
  private apps: InstalledBrowserApp[] = [];
  private gatewayRequestTransforms: RegisteredGatewayRequestTransform[] = [];
  private gatewayRoutes: RegisteredGatewayRoute[] = [];
  private providerAccountConnectors = new Map<string, GatewayPluginProviderAccountConnector>();
  private resourceOwnerIds = new Set<string>();
  private stopHooks: StopHook[] = [];
  scheduler?: AccountScheduler;
  private virtualModelProfiles: unknown[] = [];

  private onDebugError?: (error: unknown) => void;

  async start(config: AppConfig, onDebugError?: (error: unknown) => void): Promise<void> {
    await this.stop({ nextConfig: config });
    this.onDebugError = onDebugError;
    this.config = config;
    this.registerBuiltInGatewayRequestTransforms();

    const scheduler = configuredScheduler(config);
    if (!scheduler && config.Providers.some(p => p.enabled !== false &&
      p.credentials?.some(c => c.enabled !== false && c.authRef))) {
      throw new Error("Active authRef credentials require an enabled account-scheduler.");
    }
    for (const pluginConfig of config.plugins ?? []) {
      if (pluginConfig.id === schedulerId) {
        this.states.set(schedulerId, scheduler ? "starting" : "disabled");
        continue;
      }
      if (pluginConfig.enabled === false) {
        this.states.set(pluginConfig.id, "disabled");
        continue;
      }
      if (!pluginAvailableInCurrentRuntime(pluginConfig)) {
        this.states.set(pluginConfig.id, "unavailable");
        continue;
      }
      this.states.set(pluginConfig.id, "starting");
      const snapshot = this.createStateSnapshot();
      this.resourceOwnerIds.add(pluginConfig.id);
      try {
        const registry = createPageRegistry(pluginConfig, config.plugins);
        await this.loadConfiguredPlugin(pluginConfig, registry.registerPage);
        this.pages.set(pluginConfig.id, registry);
        this.states.set(pluginConfig.id, pluginRuntimeSurfacesEnabled(pluginConfig) ? "loaded" : "disabled");
      } catch (error) {
        this.states.set(pluginConfig.id, "failed");
        this.onDebugError?.(error);
        await this.rollbackConfiguredPluginLoad(pluginConfig.id, snapshot);
        console.warn(`[plugin:${pluginConfig.id}] Disabled after startup failure: ${formatError(error)}`);
      }
    }
    if (scheduler) {
      // Invalid admission policy must fail startup instead of falling back to the legacy path.
      this.scheduler = new AccountScheduler(scheduler);
      this.scheduler.start(config, async current => {
        const { getProviderAccountSnapshots } = await import("../providers/account-service.js");
        return getProviderAccountSnapshots(undefined, {}, current);
      });
      this.states.set(schedulerId, "loaded");
      const owner = config.plugins.find(item => item.id === schedulerId && item.enabled !== false)!;
      const active = this.scheduler;
      this.pages.set(schedulerId, createPageRegistry(owner, config.plugins, {
        accounts: scheduledLogins(config.Providers), state: "running", readScheduler: () => active.accountStatus()
      }));
    }
  }

  async stop(options: { nextConfig?: AppConfig } = {}): Promise<void> {
    this.pages.clear();
    this.scheduler?.stop();
    this.scheduler = undefined;
    const stopHooks = [...this.stopHooks].reverse();
    const nextEnabledPluginIds = options.nextConfig ? enabledPluginIds(options.nextConfig) : undefined;
    this.stopHooks = [];

    for (const stopHook of stopHooks) {
      try {
        await stopHook.stop({ reason: stopReasonForPlugin(stopHook.pluginId, nextEnabledPluginIds) });
      } catch (error) {
        this.onDebugError?.(error);
        console.warn(`[plugin] Stop hook failed: ${formatError(error)}`);
      }
    }

    const resourceOwnerIds = [...this.resourceOwnerIds].reverse();
    this.resourceOwnerIds.clear();
    for (const ownerId of resourceOwnerIds) {
      await backendService.stopOwner(ownerId);
    }

    this.config = undefined;
    this.states.clear();
    this.onDebugError = undefined;
    this.apps = [];
    this.coreGatewayConfig = {};
    this.coreGatewayPlugins = [];
    this.coreProviderPlugins = [];
    this.gatewayRequestTransforms = [];
    this.gatewayRoutes = [];
    this.providerAccountConnectors.clear();
    this.virtualModelProfiles = [];
  }

  hasGatewayRoutes(options: { includePluginAdminRoutes?: boolean } = {}): boolean {
    const includePluginAdminRoutes = options.includePluginAdminRoutes !== false;
    return this.gatewayRoutes.some((route) =>
      includePluginAdminRoutes || !isPluginAdminGatewayRoute(route)
    );
  }

  hasGatewayRequestTransforms(options: { includeBuiltIns?: boolean } = {}): boolean {
    const includeBuiltIns = options.includeBuiltIns !== false;
    return this.gatewayRequestTransforms.some((transform) =>
      includeBuiltIns || transform.pluginId !== "openrouter"
    );
  }

  async applyGatewayRequestTransforms(input: GatewayPluginRequestTransformInput): Promise<GatewayPluginRequestTransformOutput> {
    let body = cloneJsonObject(input.body);
    let headers = { ...input.headers };
    let routedModel = input.routedModel;
    const responseHeaders: Record<string, string> = {};
    const applied: GatewayPluginRequestTransformApplied[] = [];

    for (const transform of this.gatewayRequestTransforms) {
      const beforeBody = body;
      const beforeHeaders = headers;
      const beforeRoutedModel = routedModel;
      let result: GatewayPluginRequestTransformResult | null | undefined | false;
      try {
        result = await transform.transform({
          body: cloneJsonObject(body),
          headers: { ...headers },
          method: input.method,
          path: input.path,
          requestId: input.requestId,
          ...(routedModel ? { routedModel } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          ...(input.tokenCount !== undefined ? { tokenCount: input.tokenCount } : {}),
          url: input.url
        }, this.createRequestTransformContext(transform.pluginId));
      } catch (error) {
        this.onDebugError?.(error);
        console.warn(`[plugin:${transform.pluginId}] Request transform ${transform.id} failed: ${formatError(error)}`);
        continue;
      }
      if (!result || !isRecord(result)) {
        continue;
      }

      const changes: RequestRouteTraceChange[] = [];
      const nextBody = isRecord(result.body) ? cloneJsonObject(result.body) : body;
      if (nextBody && nextBody !== beforeBody && JSON.stringify(nextBody) !== JSON.stringify(beforeBody)) {
        body = nextBody;
        changes.push({ operation: beforeBody ? "replace" : "add", path: "/body", scope: "body" });
      }

      const nextHeaders = applyHeaderPatch(headers, result.headers);
      headers = nextHeaders.headers;
      changes.push(...nextHeaders.changes(beforeHeaders));

      if (typeof result.routedModel === "string" && result.routedModel.trim() && result.routedModel !== beforeRoutedModel) {
        routedModel = result.routedModel.trim();
        changes.push({
          ...(beforeRoutedModel ? { before: beforeRoutedModel } : {}),
          after: routedModel,
          operation: beforeRoutedModel ? "replace" : "add",
          path: "/routing/model",
          scope: "routing"
        });
      }

      const transformResponseHeaders = normalizedStringHeaders(result.responseHeaders);
      Object.assign(responseHeaders, transformResponseHeaders);
      if (changes.length > 0 || Object.keys(transformResponseHeaders).length > 0) {
        applied.push({
          changes,
          id: transform.id,
          pluginId: transform.pluginId,
          responseHeaders: transformResponseHeaders
        });
      }
    }

    return {
      applied,
      ...(body ? { body } : {}),
      headers,
      responseHeaders,
      ...(routedModel ? { routedModel } : {})
    };
  }

  getCoreGatewayConfig(): Record<string, unknown> {
    const configuredPlugins = Array.isArray(this.coreGatewayConfig.plugins)
      ? this.coreGatewayConfig.plugins
      : [];
    return {
      ...this.coreGatewayConfig,
      ...(configuredPlugins.length + this.coreGatewayPlugins.length > 0
        ? { plugins: [...configuredPlugins, ...this.coreGatewayPlugins] }
        : {})
    };
  }

  getCoreProviderPlugins(): unknown[] {
    return [...this.coreProviderPlugins];
  }

  getVirtualModelProfiles(): unknown[] {
    return [...this.virtualModelProfiles];
  }

  getApps(): InstalledBrowserApp[] {
    return this.apps.map((app) => ({ ...app }));
  }

  getProviderAccountConnector(pluginId: string, connectorId: string): GatewayPluginProviderAccountConnector | undefined {
    return this.providerAccountConnectors.get(providerAccountConnectorKey(pluginId, connectorId));
  }

  matchGatewayRoute(method: string | undefined, requestPath: string): GatewayPluginRouteMatch | undefined {
    const normalizedMethod = (method || "GET").toUpperCase();
    return this.gatewayRoutes.find((route) => {
      if (route.methods?.length && !route.methods.includes(normalizedMethod)) {
        return false;
      }
      if (route.path && requestPath === route.path) {
        return true;
      }
      if (route.pathPrefix && matchesPathPrefix(route.pathPrefix, requestPath)) {
        return true;
      }
      return false;
    });
  }

  async handleGatewayRoute(route: GatewayPluginRouteMatch, request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!this.config) {
      throw new Error("Gateway plugin service is not configured.");
    }
    try {
      await route.handler(request, response, this.createRouteContext(route.pluginId));
    } catch (error) {
      this.onDebugError?.(error);
      console.warn(`[plugin:${route.pluginId}] Gateway route ${route.id} failed: ${formatError(error)}`);
      if (!response.headersSent) {
        sendJson(response, 500, { error: { message: formatError(error) } });
      } else {
        response.destroy(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  private async loadConfiguredPlugin(pluginConfig: GatewayPluginConfig, registerPage: GatewayPluginContext["registerPage"]): Promise<void> {
    assertPluginEngine(pluginConfig.engines);
    const permissions = pluginPermissionAccess(pluginConfig);
    const host = createPluginBrowser(pluginConfig);
    if (host) {
      this.browsers.set(pluginConfig.id, browserClient(host));
      this.stopHooks.push({ pluginId: pluginConfig.id, stop: () => {
        this.browsers.delete(pluginConfig.id);
        host.dispose();
      } });
    }
    if (pluginConfig.runtime === "application-v1") {
      if (!pluginConfig.permissions) throw new Error("Applications must explicitly declare permissions.");
      this.requirePluginSurface(pluginConfig, "apps", "launch an application");
      for (const permission of ["trusted-code", "apps", "http-backends"] as const) {
        this.requirePluginPermission(permissions, permission, "launch an application");
      }
      if (pluginConfig.coreGateway || pluginConfig.permissions?.some(p =>
        !["trusted-code", "apps", "http-backends", "sqlite-store", "browser", "pages"].includes(p)) || !pluginConfig.module) {
        throw new Error("Invalid application permissions or entry point.");
      }
      const file = verifiedModule(pluginConfig.module, pluginConfig.integrity);
      const app = await startApplication(pluginConfig, file, this.config!, !!this.onDebugError, host);
      this.stopHooks.push({ pluginId: pluginConfig.id, stop: app.stop });
      this.registerApp(pluginConfig.id, { id: pluginConfig.id, name: pluginConfig.apps?.[0]?.name || pluginConfig.id, url: app.url });
      return;
    }
    // Check the complete release before registering even its static surfaces.
    if (pluginConfig.integrity !== undefined) {
      if (!pluginConfig.module) throw new Error("Missing pinned module.");
      verifiedModule(pluginConfig.module, pluginConfig.integrity);
    }
    if (pluginSurfaceEnabled(pluginConfig, "provider")) {
      this.registerConfiguredProvider(pluginConfig, permissions);
    }
    if (pluginSurfaceEnabled(pluginConfig, "gateway")) {
      this.registerConfiguredGateway(pluginConfig, permissions);
    }
    if (pluginSurfaceEnabled(pluginConfig, "apps")) {
      this.registerConfiguredApps(pluginConfig, permissions);
    }

    const modulePath = pluginConfig.module;
    if (!modulePath || !pluginRuntimeSurfacesEnabled(pluginConfig)) {
      return;
    }

    this.requirePluginPermission(permissions, "trusted-code", "load and execute plugin JavaScript");
    const loadedPlugin = await loadPluginModule(modulePath);
    const plugin = normalizeLoadedPlugin(loadedPlugin);
    const context = this.createPluginContext(pluginConfig, permissions, registerPage);
    const registration = plugin.setup
      ? await plugin.setup(context)
      : plugin.activate
        ? await plugin.activate(context)
        : undefined;

    if (registration) {
      for (const page of registration.pages ?? []) registerPage(page);
      this.applyPluginRegistration(pluginConfig, registration, permissions);
    }
    if (plugin.stop) {
      this.stopHooks.push({
        pluginId: pluginConfig.id,
        stop: (event) => plugin.stop?.(event)
      });
    }
  }

  private applyPluginRegistration(pluginConfig: GatewayPluginConfig, registration: GatewayPluginRegistration, permissions: PluginPermissionAccess): void {
    const pluginId = pluginConfig.id;
    if ((registration.apps ?? []).length > 0) {
      this.requirePluginSurface(pluginConfig, "apps", "register browser apps");
      this.requirePluginPermission(permissions, "apps", "register browser apps");
    }
    for (const app of registration.apps ?? []) {
      this.registerApp(pluginId, app);
    }
    if ((registration.gatewayRoutes ?? []).length > 0) {
      this.requirePluginSurface(pluginConfig, "gateway", "register gateway routes");
      this.requirePluginPermission(permissions, "gateway-routes", "register gateway routes");
    }
    for (const route of registration.gatewayRoutes ?? []) {
      this.registerGatewayRoute(pluginId, route);
    }
    if ((registration.gatewayRequestTransforms ?? []).length > 0) {
      this.requirePluginSurface(pluginConfig, "gateway", "register gateway request transforms");
      this.requirePluginPermission(permissions, "gateway-request-transforms", "register gateway request transforms");
    }
    for (const transform of registration.gatewayRequestTransforms ?? []) {
      this.registerGatewayRequestTransform(pluginId, transform);
    }
    if ((registration.providerAccountConnectors ?? []).length > 0) {
      this.requirePluginSurface(pluginConfig, "provider", "register provider account connectors");
      this.requirePluginPermission(permissions, "provider-account-connectors", "register provider account connectors");
    }
    for (const connector of registration.providerAccountConnectors ?? []) {
      this.registerProviderAccountConnector(pluginId, connector);
    }
    if ((registration.coreGateway?.providerPlugins ?? []).length > 0) {
      this.requirePluginSurface(pluginConfig, "provider", "register core provider plugins");
      this.requirePluginPermission(permissions, "core-provider-plugins", "register core provider plugins");
    }
    for (const providerPlugin of registration.coreGateway?.providerPlugins ?? []) {
      this.coreProviderPlugins.push(providerPlugin);
    }
    if (((registration.coreGateway?.virtualModelProfiles ?? []).length + (registration.virtualModelProfiles ?? []).length) > 0) {
      this.requirePluginSurface(pluginConfig, "gateway", "register virtual model profiles");
      this.requirePluginPermission(permissions, "virtual-model-profiles", "register virtual model profiles");
    }
    for (const profile of [
      ...(registration.coreGateway?.virtualModelProfiles ?? []),
      ...(registration.virtualModelProfiles ?? [])
    ]) {
      this.virtualModelProfiles.push(profile);
    }
    if ((registration.coreGateway?.plugins ?? []).length > 0) {
      this.requirePluginSurface(pluginConfig, "gateway", "register core gateway plugins");
      this.requirePluginPermission(permissions, "core-gateway-plugins", "register core gateway plugins");
    }
    for (const plugin of registration.coreGateway?.plugins ?? []) {
      this.coreGatewayPlugins.push(plugin);
    }
    if (registration.coreGateway?.config) {
      this.requirePluginSurface(pluginConfig, "gateway", "register core gateway config");
      this.requirePluginPermission(permissions, "core-gateway-config", "register core gateway config");
      this.coreGatewayConfig = mergeCoreGatewayConfig(this.coreGatewayConfig, registration.coreGateway.config);
    }
    if (registration.stop) {
      this.stopHooks.push({ pluginId, stop: registration.stop });
    }
    if (registration.onStop) {
      this.stopHooks.push({ pluginId, stop: registration.onStop });
    }
  }

  private registerConfiguredApps(pluginConfig: GatewayPluginConfig, permissions: PluginPermissionAccess): void {
    if ((pluginConfig.apps ?? []).length > 0) {
      this.requirePluginPermission(permissions, "apps", "register configured browser apps");
    }
    for (const app of pluginConfig.apps ?? []) {
      this.registerApp(pluginConfig.id, app);
    }
  }

  private registerApp(pluginId: string, app: GatewayPluginAppConfig): void {
    const normalized = normalizePluginApp(pluginId, app, this.apps.length + 1);
    if (!normalized) {
      return;
    }
    this.apps = this.apps.filter((item) => !(item.pluginId === pluginId && item.id === normalized.id));
    this.apps.push(normalized);
  }

  private registerConfiguredProvider(pluginConfig: GatewayPluginConfig, permissions: PluginPermissionAccess): void {
    if ((pluginConfig.coreGateway?.providerPlugins ?? []).length > 0) {
      this.requirePluginPermission(permissions, "core-provider-plugins", "register configured core provider plugins");
    }
    for (const providerPlugin of pluginConfig.coreGateway?.providerPlugins ?? []) {
      this.coreProviderPlugins.push(providerPlugin);
    }
  }

  private registerConfiguredGateway(pluginConfig: GatewayPluginConfig, permissions: PluginPermissionAccess): void {
    if ((pluginConfig.coreGateway?.virtualModelProfiles ?? []).length > 0) {
      this.requirePluginPermission(permissions, "virtual-model-profiles", "register configured virtual model profiles");
    }
    for (const profile of pluginConfig.coreGateway?.virtualModelProfiles ?? []) {
      this.virtualModelProfiles.push(profile);
    }
    if ((pluginConfig.coreGateway?.plugins ?? []).length > 0) {
      this.requirePluginPermission(permissions, "core-gateway-plugins", "register configured core gateway plugins");
    }
    for (const plugin of pluginConfig.coreGateway?.plugins ?? []) {
      this.coreGatewayPlugins.push(plugin);
    }
    if (pluginConfig.coreGateway?.config) {
      this.requirePluginPermission(permissions, "core-gateway-config", "register configured core gateway config");
      this.coreGatewayConfig = mergeCoreGatewayConfig(this.coreGatewayConfig, pluginConfig.coreGateway.config);
    }
  }

  private registerGatewayRoute(pluginId: string, route: GatewayPluginRouteRegistration): void {
    if (!route.path && !route.pathPrefix) {
      throw new Error(`Plugin ${pluginId} registered a gateway route without path or pathPrefix.`);
    }

    this.gatewayRoutes.push({
      auth: route.auth ?? "gateway",
      handler: route.handler,
      id: route.id || `${pluginId}:gateway:${this.gatewayRoutes.length + 1}`,
      methods: normalizeMethods(route),
      path: normalizeRoutePath(route.path),
      pathPrefix: normalizeRoutePath(route.pathPrefix),
      pluginId
    });
  }

  private registerGatewayRequestTransform(pluginId: string, transform: GatewayPluginRequestTransformRegistration): void {
    if (typeof transform.transform !== "function") {
      throw new Error(`Plugin ${pluginId} registered an invalid gateway request transform.`);
    }
    this.gatewayRequestTransforms.push({
      id: transform.id?.trim() || `${pluginId}:request-transform:${this.gatewayRequestTransforms.length + 1}`,
      pluginId,
      transform: transform.transform
    });
  }

  private registerBuiltInGatewayRequestTransforms(): void {
    this.gatewayRequestTransforms.push({
      id: "openrouter-discount-provider-router",
      pluginId: "openrouter",
      transform: openRouterDiscountProviderRouterTransform
    });
  }

  private createPluginContext(pluginConfig: GatewayPluginConfig, permissions: PluginPermissionAccess,
    registerPage: GatewayPluginContext["registerPage"]): GatewayPluginContext {
    const pluginDataDir = path.join(DATADIR, "plugins", sanitizeFileSegment(pluginConfig.id));
    mkdirSync(pluginDataDir, { recursive: true });
    const logger = createPluginLogger(pluginConfig.id);
    const pluginPermissions = pluginPermissionList(permissions);

    return {
      registerPage,
      browser: this.browsers.get(pluginConfig.id) ?? browserClient(),
      config: this.config ?? ({} as AppConfig),
      logger,
      paths: {
        configDir: CONFIGDIR,
        dataDir: DATADIR,
        pluginDataDir
      },
      pluginConfig: pluginConfig.config,
      pluginId: pluginConfig.id,
      permissions: pluginPermissions,
      openSqliteStore: (options) => {
        this.requirePluginPermission(permissions, "sqlite-store", "open a SQLite store");
        return this.openSqliteStore(pluginConfig.id, pluginDataDir, options);
      },
      registerCoreGatewayPlugin: (plugin) => {
        this.requirePluginSurface(pluginConfig, "gateway", "register core gateway plugins");
        this.requirePluginPermission(permissions, "core-gateway-plugins", "register core gateway plugins");
        this.coreGatewayPlugins.push(plugin);
      },
      registerCoreGatewayProviderPlugin: (providerPlugin) => {
        this.requirePluginSurface(pluginConfig, "provider", "register core provider plugins");
        this.requirePluginPermission(permissions, "core-provider-plugins", "register core provider plugins");
        this.coreProviderPlugins.push(providerPlugin);
      },
      registerCoreGatewayVirtualModelProfile: (profile) => {
        this.requirePluginSurface(pluginConfig, "gateway", "register virtual model profiles");
        this.requirePluginPermission(permissions, "virtual-model-profiles", "register virtual model profiles");
        this.virtualModelProfiles.push(profile);
      },
      registerApp: (app) => {
        this.requirePluginSurface(pluginConfig, "apps", "register browser apps");
        this.requirePluginPermission(permissions, "apps", "register browser apps");
        this.registerApp(pluginConfig.id, app);
      },
      registerGatewayRoute: (route) => {
        this.requirePluginSurface(pluginConfig, "gateway", "register gateway routes");
        this.requirePluginPermission(permissions, "gateway-routes", "register gateway routes");
        this.registerGatewayRoute(pluginConfig.id, route);
      },
      registerGatewayRequestTransform: (transform) => {
        this.requirePluginSurface(pluginConfig, "gateway", "register gateway request transforms");
        this.requirePluginPermission(permissions, "gateway-request-transforms", "register gateway request transforms");
        this.registerGatewayRequestTransform(pluginConfig.id, transform);
      },
      registerHttpBackend: (backend) => {
        this.requirePluginSurface(pluginConfig, "gateway", "register HTTP backends");
        this.requirePluginPermission(permissions, "http-backends", "register HTTP backends");
        return this.registerHttpBackend(pluginConfig.id, pluginDataDir, logger, permissions, backend);
      },
      registerProviderAccountConnector: (connector) => {
        this.requirePluginSurface(pluginConfig, "provider", "register provider account connectors");
        this.requirePluginPermission(permissions, "provider-account-connectors", "register provider account connectors");
        this.registerProviderAccountConnector(pluginConfig.id, connector);
      }
    };
  }

  private registerProviderAccountConnector(pluginId: string, connector: GatewayPluginProviderAccountConnector): void {
    const id = connector.id.trim();
    if (!id || typeof connector.resolve !== "function") {
      throw new Error(`Plugin ${pluginId} registered an invalid provider account connector.`);
    }
    const browser = this.browsers.get(pluginId) ?? browserClient();
    this.providerAccountConnectors.set(providerAccountConnectorKey(pluginId, id), {
      ...connector,
      resolve: request => connector.resolve({ ...request, browser }),
      id
    });
  }

  private createRequestTransformContext(pluginId: string): GatewayPluginRequestTransformContext {
    const pluginConfig = this.config?.plugins.find((plugin) => plugin.id === pluginId);
    const permissions = pluginPermissionAccess(pluginConfig ?? { id: pluginId });
    const pluginPermissions = pluginPermissionList(permissions);
    const pluginDataDir = path.join(DATADIR, "plugins", sanitizeFileSegment(pluginId));
    const logger = createPluginLogger(pluginId);
    return {
      config: this.config ?? ({} as AppConfig),
      logger,
      paths: {
        configDir: CONFIGDIR,
        dataDir: DATADIR,
        pluginDataDir
      },
      permissions: pluginPermissions,
      pluginConfig: pluginConfig?.config,
      pluginId,
      openSqliteStore: (options) => {
        this.requirePluginPermission(permissions, "sqlite-store", "open a SQLite store");
        return this.openSqliteStore(pluginId, pluginDataDir, options);
      }
    };
  }

  private createRouteContext(pluginId: string): GatewayPluginRouteContext {
    const pluginConfig = this.config?.plugins.find((plugin) => plugin.id === pluginId);
    const permissions = pluginPermissionAccess(pluginConfig ?? { id: pluginId });
    const pluginPermissions = pluginPermissionList(permissions);
    const pluginDataDir = path.join(DATADIR, "plugins", sanitizeFileSegment(pluginId));
    const logger = createPluginLogger(pluginId);
    return {
      config: this.config ?? ({} as AppConfig),
      logger,
      paths: {
        configDir: CONFIGDIR,
        dataDir: DATADIR,
        pluginDataDir
      },
      permissions: pluginPermissions,
      pluginConfig: pluginConfig?.config,
      pluginId,
      openSqliteStore: (options) => {
        this.requirePluginPermission(permissions, "sqlite-store", "open a SQLite store");
        return this.openSqliteStore(pluginId, pluginDataDir, options);
      },
      readBody,
      readJson,
      sendJson
    };
  }

  private async registerHttpBackend(
    pluginId: string,
    pluginDataDir: string,
    logger: PluginLogger,
    permissions: PluginPermissionAccess,
    backend: GatewayPluginHttpBackendRegistration
  ): Promise<RegisteredHttpBackend> {
    const pluginPermissions = pluginPermissionList(permissions);
    return backendService.registerHttpBackend(pluginId, {
      host: backend.host,
      id: backend.id,
      port: backend.port,
      handler: (request, response) =>
        backend.handler(request, response, {
          config: this.config ?? ({} as AppConfig),
          logger,
          paths: {
            configDir: CONFIGDIR,
            dataDir: DATADIR,
            pluginDataDir
          },
          permissions: pluginPermissions,
          pluginConfig: this.config?.plugins.find((plugin) => plugin.id === pluginId)?.config,
          pluginId,
          openSqliteStore: (options) => {
            this.requirePluginPermission(permissions, "sqlite-store", "open a SQLite store");
            return this.openSqliteStore(pluginId, pluginDataDir, options);
          },
          readBody,
          readJson,
          sendJson
        })
    });
  }

  private async openSqliteStore(
    pluginId: string,
    pluginDataDir: string,
    options: PluginSqliteStoreOptions = {}
  ): Promise<PluginSqliteStore> {
    return backendService.openSqliteStore(pluginId, pluginDataDir, options);
  }

  private requirePluginPermission(
    access: PluginPermissionAccess,
    permission: GatewayPluginPermission,
    action: string
  ): void {
    if (!access.explicit) {
      throw new Error(`Plugin ${access.pluginId} must explicitly declare permissions to ${action}.`);
    }
    if (access.permissions.has(permission)) {
      return;
    }
    throw new Error(`Plugin ${access.pluginId} requires permission "${permission}" to ${action}.`);
  }

  private requirePluginSurface(pluginConfig: GatewayPluginConfig, surface: GatewayPluginSurface, action: string): void {
    if (pluginSurfaceEnabled(pluginConfig, surface)) {
      return;
    }
    throw new Error(`Plugin ${pluginConfig.id} has ${surface} surface disabled and cannot ${action}.`);
  }

  private createStateSnapshot(): PluginServiceStateSnapshot {
    return {
      apps: [...this.apps],
      coreGatewayConfig: { ...this.coreGatewayConfig },
      coreGatewayPlugins: [...this.coreGatewayPlugins],
      coreProviderPlugins: [...this.coreProviderPlugins],
      gatewayRequestTransforms: [...this.gatewayRequestTransforms],
      gatewayRoutes: [...this.gatewayRoutes],
      providerAccountConnectors: new Map(this.providerAccountConnectors),
      resourceOwnerIds: new Set(this.resourceOwnerIds),
      stopHooks: [...this.stopHooks],
      virtualModelProfiles: [...this.virtualModelProfiles]
    };
  }

  private async rollbackConfiguredPluginLoad(pluginId: string, snapshot: PluginServiceStateSnapshot): Promise<void> {
    const newStopHooks = this.stopHooks.slice(snapshot.stopHooks.length).reverse();
    this.apps = snapshot.apps;
    this.coreGatewayConfig = snapshot.coreGatewayConfig;
    this.coreGatewayPlugins = snapshot.coreGatewayPlugins;
    this.coreProviderPlugins = snapshot.coreProviderPlugins;
    this.gatewayRequestTransforms = snapshot.gatewayRequestTransforms;
    this.gatewayRoutes = snapshot.gatewayRoutes;
    this.providerAccountConnectors = snapshot.providerAccountConnectors;
    this.resourceOwnerIds = snapshot.resourceOwnerIds;
    this.stopHooks = snapshot.stopHooks;
    this.virtualModelProfiles = snapshot.virtualModelProfiles;

    for (const stopHook of newStopHooks) {
      try {
        await stopHook.stop({ reason: "disabled" });
      } catch (error) {
        console.warn(`[plugin:${pluginId}] Rollback stop hook failed: ${formatError(error)}`);
      }
    }

    try {
      await backendService.stopOwner(pluginId);
    } catch (error) {
      console.warn(`[plugin:${pluginId}] Rollback resource cleanup failed: ${formatError(error)}`);
    }
  }
}

export const pluginService = new GatewayPluginService();

function pluginPermissionAccess(pluginConfig: Pick<GatewayPluginConfig, "enabled" | "id" | "permissions">): PluginPermissionAccess {
  const permissions = pluginConfig.permissions
    ?? knownGatewayPluginDefaultPermissions(pluginConfig.id)
    ?? (pluginConfig.enabled === true ? undefined : [...GATEWAY_PLUGIN_PERMISSION_IDS]);
  return {
    explicit: permissions !== undefined,
    permissions: new Set(permissions ?? []),
    pluginId: pluginConfig.id
  };
}

function pluginPermissionList(access: PluginPermissionAccess): GatewayPluginPermission[] {
  return [...access.permissions];
}

export function verifiedModule(modulePath: string, integrity?: string) {
  const resolved = resolvePluginModule(modulePath);
  if (integrity !== undefined) {
    const hash = normalizeSha256Integrity(integrity);
    if (!hash) throw new Error("Missing pinned module digest.");
    assertPublishedDigest(hash);
    verifySha256(readFileSync(resolved), hash, resolved);
  }
  return resolved;
}

async function loadPluginModule(modulePath: string): Promise<unknown> {
  const resolved = resolvePluginModule(modulePath);
  delete requireFromHere.cache[resolved];
  const cacheBust = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return import(`${pathToFileURL(resolved).href}?v=${cacheBust}`);
}

function resolvePluginModule(modulePath: string): string {
  const resolved = requireFromHere.resolve(resolveLocalModulePath(modulePath, "Plugin module"));
  assertJavaScriptModulePath(resolved, "Plugin module");
  return resolved;
}

function resolveLocalModulePath(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${label} path is required.`);
  }

  const expanded = expandHome(trimmed);
  if (path.isAbsolute(expanded)) {
    return expanded;
  }
  if (isProtocolSpecifier(expanded)) {
    throw new Error(`${label} must be a local JavaScript file path, not a URL or protocol specifier.`);
  }
  if (!expanded.startsWith(".")) {
    throw new Error(`${label} must be an explicit local JavaScript path. Package specifiers are not loaded from configuration.`);
  }

  const resolved = path.resolve(CONFIGDIR, expanded);
  if (!isPathInside(resolved, CONFIGDIR)) {
    throw new Error(`${label} relative paths must stay inside the miwu config directory.`);
  }
  return resolved;
}

function assertJavaScriptModulePath(resolved: string, label: string): void {
  const extension = path.extname(resolved).toLowerCase();
  if (![".cjs", ".js", ".mjs"].includes(extension)) {
    throw new Error(`${label} must resolve to a JavaScript module file.`);
  }
}

function isProtocolSpecifier(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value);
}

function isPathInside(file: string, root: string): boolean {
  const relative = path.relative(root, file);
  return relative === "" || (Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative));
}

function normalizeLoadedPlugin(moduleValue: unknown): LoadedPlugin {
  const record = isRecord(moduleValue) ? moduleValue : {};
  const candidate = record.default ?? record.plugin ?? moduleValue;
  if (typeof candidate === "function") {
    return { setup: candidate as LoadedPlugin["setup"] };
  }
  if (isRecord(candidate)) {
    return candidate as LoadedPlugin;
  }
  throw new Error("Plugin module must export a function, default plugin, or plugin object.");
}

function normalizePluginApp(pluginId: string, app: GatewayPluginAppConfig, index: number): InstalledBrowserApp | undefined {
  const name = app.name?.trim();
  const url = normalizePluginAppUrl(app.url);
  if (!name || !url) {
    return undefined;
  }

  return {
    ...(app.description?.trim() ? { description: app.description.trim() } : {}),
    ...(app.icon?.trim() ? { icon: app.icon.trim() } : {}),
    id: app.id?.trim() || sanitizeFileSegment(`${name}-${url}`) || `app-${index}`,
    name,
    pluginId,
    url
  };
}

function normalizePluginAppUrl(value: string | undefined): string {
  const trimmed = value?.trim() || "";
  if (!trimmed) {
    return "";
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return new URL(trimmed).toString();
  }
  if (trimmed.startsWith("//")) {
    throw new Error("Plugin app URL cannot be protocol-relative.");
  }
  if (isProtocolSpecifier(trimmed)) {
    throw new Error("Plugin app URL must be an http(s) URL or a miwu gateway path.");
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function normalizeMethods(route: GatewayPluginRouteRegistration): string[] | undefined {
  const methods = [...(route.methods ?? []), ...(route.method ? [route.method] : [])]
    .map((method) => method.trim().toUpperCase())
    .filter(Boolean);
  return methods.length ? [...new Set(methods)] : undefined;
}

function normalizeRoutePath(value: string | undefined): string | undefined {
  if (typeof value !== "string" || !value.trim()) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function matchesPathPrefix(prefix: string, requestPath: string): boolean {
  const normalizedPrefix = normalizeRoutePath(prefix) ?? "/";
  const normalizedPath = normalizeRoutePath(requestPath) ?? "/";
  return normalizedPath === normalizedPrefix || normalizedPath.startsWith(`${normalizedPrefix.replace(/\/+$/, "")}/`);
}

function isPluginAdminGatewayRoute(route: RegisteredGatewayRoute): boolean {
  const routePath = normalizeRoutePath(route.pathPrefix ?? route.path) ?? "/";
  return routePath === "/plugins" || routePath.startsWith("/plugins/");
}

function createPluginLogger(pluginId: string): PluginLogger {
  const prefix = `[plugin:${pluginId}]`;
  return {
    debug: (...args) => console.debug(prefix, ...args),
    error: (...args) => console.error(prefix, ...args),
    info: (...args) => console.info(prefix, ...args),
    warn: (...args) => console.warn(prefix, ...args)
  };
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown): void {
  response.writeHead(statusCode, { "content-type": "application/json" });
  response.end(`${JSON.stringify(body)}\n`);
}

function readJson(request: IncomingMessage): Promise<unknown> {
  return readBody(request).then((body) => JSON.parse(body.toString("utf8") || "{}") as unknown);
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    request.once("end", () => resolve(Buffer.concat(chunks)));
    request.once("error", reject);
  });
}

function expandHome(value: string): string {
  if (value === "~") {
    return os.homedir();
  }
  if (value.startsWith("~/")) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

function sanitizeFileSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "plugin";
}

function cloneJsonObject(value: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!value) {
    return undefined;
  }
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function applyHeaderPatch(
  headers: Record<string, string>,
  patch: GatewayPluginRequestTransformResult["headers"]
): { changes: (before: Record<string, string>) => RequestRouteTraceChange[]; headers: Record<string, string> } {
  const next = { ...headers };
  if (!isRecord(patch)) {
    return { changes: () => [], headers: next };
  }

  const touched = new Set<string>();
  for (const [rawName, rawValue] of Object.entries(patch)) {
    const name = rawName.trim().toLowerCase();
    if (!name) {
      continue;
    }
    touched.add(name);
    if (rawValue === undefined || rawValue === null) {
      delete next[name];
    } else {
      next[name] = String(rawValue);
    }
  }

  return {
    headers: next,
    changes: (before) => [...touched].flatMap((name) => {
      const beforeValue = before[name];
      const afterValue = next[name];
      if (Object.is(beforeValue, afterValue)) {
        return [];
      }
      return [{
        ...(afterValue === undefined ? {} : { after: afterValue }),
        ...(beforeValue === undefined ? {} : { before: beforeValue }),
        operation: beforeValue === undefined ? "add" : afterValue === undefined ? "remove" : "replace",
        path: `/headers/${escapeJsonPointer(name)}`,
        scope: "headers"
      } satisfies RequestRouteTraceChange];
    })
  };
}

function normalizedStringHeaders(value: GatewayPluginRequestTransformResult["responseHeaders"]): Record<string, string> {
  if (!isRecord(value)) {
    return {};
  }
  const headers: Record<string, string> = {};
  for (const [rawName, rawValue] of Object.entries(value)) {
    const name = rawName.trim().toLowerCase();
    if (!name || rawValue === undefined || rawValue === null) {
      continue;
    }
    headers[name] = String(rawValue);
  }
  return headers;
}

function escapeJsonPointer(value: string): string {
  return value.replace(/~/g, "~0").replace(/\//g, "~1");
}

function providerAccountConnectorKey(pluginId: string, connectorId: string): string {
  return `${pluginId.trim()}:${connectorId.trim()}`;
}

function pluginSurfaceEnabled(pluginConfig: Pick<GatewayPluginConfig, "id" | "surfaces">, surface: GatewayPluginSurface): boolean {
  const surfaces = pluginConfig.surfaces ?? knownGatewayPluginDefaultSurfaces(pluginConfig.id);
  return surfaces?.[surface] !== false;
}

function pluginRuntimeSurfacesEnabled(pluginConfig: Pick<GatewayPluginConfig, "id" | "surfaces">): boolean {
  return pluginSurfaceEnabled(pluginConfig, "apps") ||
    pluginSurfaceEnabled(pluginConfig, "gateway") ||
    pluginSurfaceEnabled(pluginConfig, "provider");
}

function pluginAvailableInCurrentRuntime(pluginConfig: Pick<GatewayPluginConfig, "id">): boolean {
  return !isDesktopOnlyClaudeBrowserPlugin(pluginConfig.id) || isDesktopAppRuntime();
}

function isDesktopOnlyClaudeBrowserPlugin(pluginId: string): boolean {
  return pluginId === CLAUDE_DESIGN_PLUGIN_ID || pluginId === CLAUDE_SHIP_PLUGIN_ID;
}

function enabledPluginIds(config: AppConfig): Set<string> {
  return new Set((config.plugins ?? [])
    .filter((plugin) => plugin.enabled !== false && pluginAvailableInCurrentRuntime(plugin) && pluginRuntimeSurfacesEnabled(plugin))
    .map((plugin) => plugin.id));
}

function stopReasonForPlugin(pluginId: string, nextEnabledPluginIds: Set<string> | undefined): GatewayPluginStopReason {
  if (!nextEnabledPluginIds) {
    return "stop";
  }
  return nextEnabledPluginIds.has(pluginId) ? "reload" : "disabled";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeCoreGatewayConfig(
  current: Record<string, unknown>,
  patch: Record<string, unknown>,
  path: string[] = []
): Record<string, unknown> {
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    const previous = next[key];
    const childPath = [...path, key];
    if (isRecord(previous) && isRecord(value)) {
      next[key] = mergeCoreGatewayConfig(previous, value, childPath);
      continue;
    }
    if (
      Array.isArray(previous) &&
      Array.isArray(value) &&
      shouldAppendCoreGatewayConfigArray(childPath)
    ) {
      next[key] = [...previous, ...value];
      continue;
    }
    next[key] = value;
  }
  return next;
}

function shouldAppendCoreGatewayConfigArray(path: string[]): boolean {
  const key = path.join(".");
  return key === "plugins" || key === "agent.mcpServers";
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
