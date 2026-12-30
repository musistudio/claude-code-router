import type { AppConfig } from "@miwu/core/contracts/app";

export function shouldRestartGatewayForRuntimeConfigChange(previousConfig: AppConfig, nextConfig: AppConfig): boolean {
  return runtimeGatewayConfigSignature(previousConfig) !== runtimeGatewayConfigSignature(nextConfig);
}

function runtimeGatewayConfigSignature(config: AppConfig): string {
  return JSON.stringify({
    APIKEY: config.APIKEY,
    APIKEYS: config.APIKEYS,
    API_TIMEOUT_MS: config.API_TIMEOUT_MS,
    CUSTOM_ROUTER_PATH: config.CUSTOM_ROUTER_PATH,
    HOST: config.HOST,
    PORT: config.PORT,
    Providers: config.Providers,
    Router: config.Router,
    agent: config.agent,
    contextArchive: config.contextArchive,
    gateway: config.gateway,
    mediaTools: config.mediaTools,
    observability: {
      requestLogRetentionDays: config.observability.requestLogRetentionDays,
      requestLogBodyCapture: config.observability.requestLogBodyCapture,
      requestLogMaxBodyBytes: config.observability.requestLogMaxBodyBytes,
      requestLogSuccessSampleRate: config.observability.requestLogs
        ? config.observability.requestLogSuccessSampleRate : undefined,
      requestLogs: config.observability.requestLogs
    },
    plugins: config.plugins?.map(({ author: _author, homepage: _homepage, repository: _repository, versionPinned: _pin, previousRelease: _previous, ...runtime }) => runtime),
    preferredProvider: config.preferredProvider,
    profile: config.profile,
    providerPlugins: config.providerPlugins,
    proxy: config.proxy,
    toolHub: config.toolHub,
    virtualModelProfiles: config.virtualModelProfiles
  });
}
