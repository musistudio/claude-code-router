// Kept free of imports so the CLI schema builder can embed these contracts.
export type PluginTestStep = {
  request?: {
    mode?: "setup" | "request" | "transform" | "browser" | "connector";
    path?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
    routedModel?: string;
    sessionId?: string;
    tokenCount?: number;
    connector?: string;
    fixture?: unknown;
  };
  expect: {
    state?: string;
    status?: number;
    body?: unknown;
    headers?: Record<string, string>;
    response?: Record<string, unknown>;
    transform?: Record<string, unknown>;
    meters?: unknown[];
    snapshot?: Record<string, unknown>;
    routes?: unknown[];
    transforms?: string[];
    apps?: string[];
    pages?: string[];
    coreProviderPlugins?: number;
    virtualModels?: number;
    logsContain?: string;
  };
};
export type PluginTestCase = {
  name: string;
  config?: Record<string, unknown>;
  steps?: PluginTestStep[];
  request?: PluginTestStep["request"];
  expect?: PluginTestStep["expect"];
};
export type PluginTestSuite = { tests: PluginTestCase[] };
