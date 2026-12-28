import { normalizeTrayText } from "@ccr/core/contracts/tray-text";
import {
  CLAUDE_CODE_DEFAULT_ENV,
  DEFAULT_TRAY_COMPONENT_VARIANTS,
  DEFAULT_TRAY_WIDGETS,
  DEFAULT_TRAY_WINDOW_MODULES,
  type AppConfig
} from "@ccr/core/contracts/app";
import { defaultRequestLogBodyBytes } from "@ccr/core/observability/request-log-limits";
import { defaultOverviewSettings } from "@ccr/core/contracts/overview";

export type DefaultAppConfigOptions = {
  coreHost?: string;
};

export function createDefaultAppConfig(options: DefaultAppConfigOptions = {}): AppConfig {
  const coreHost = options.coreHost ?? "127.0.0.1";
  return {
    APIKEY: "",
    APIKEYS: [],
    API_TIMEOUT_MS: 600000,
    CUSTOM_ROUTER_PATH: "",
    HOST: "127.0.0.1",
    PORT: 3456,
    Providers: [],
    Router: {
      fallback: {
        mode: "off",
        models: [],
        retryCount: 1
      },
      rules: []
    },
    agent: {
      mcpServers: []
    },
    autoStart: false,
    botConfigs: [],
    botGateway: {
      acknowledgeEvents: false,
      args: [],
      authType: "",
      autoStartIntegration: true,
      command: "",
      createIntegration: false,
      credentials: {},
      cwd: "",
      enabled: false,
      forwardAllAgentMessages: true,
      handoff: {
        enabled: false,
        idleSeconds: 30,
        phoneBluetoothTargets: [],
        phoneWifiTargets: [],
        screenLock: true,
        userIdle: true
      },
      integrationConfig: {},
      integrationId: "",
      language: "auto",
      maxAttachmentBytes: 20 * 1024 * 1024,
      maxTurnTimeMs: 10 * 60 * 1000,
      mediaEnabled: true,
      messageChunkChars: 3500,
      platform: "none",
      pollIntervalMs: 2000,
      requestTimeoutMs: 600000,
      sessionIdleMinutes: 0,
      shellEnabled: false,
      sourceDir: "",
      startupTimeoutMs: 10000,
      stateDir: "",
      streamReplies: false,
      tenantId: "ccr"
    },
    contextArchive: {
      enabled: false,
      maxBytes: 512 * 1024 * 1024,
      maxSnapshotBytes: 32 * 1024 * 1024,
      maxSnapshots: 200,
      mcpEnabled: true,
      replayTimeoutMs: 60000,
      retentionDays: 30,
      storagePath: "",
      toolName: "ccr_history_ask"
    },
    gateway: {
      coreHost,
      corePort: 3457,
      enabled: true,
      host: "127.0.0.1",
      port: 3456
    },
    mediaTools: {
      allowedInputRoots: [],
      artifactTtlHours: 24,
      enabled: false,
      jobTimeoutMs: 600000,
      maxImageConcurrency: 2,
      maxVideoConcurrency: 1
    },
    launchAtLogin: false,
    observability: {
      agentAnalysis: false,
      requestLogRetentionDays: 1,
      requestLogBodyCapture: "none",
      requestLogMaxBodyBytes: defaultRequestLogBodyBytes,
      requestLogSuccessSampleRate: 1,
      requestLogs: false
    },
    preferredProvider: "",
    plugins: [],
    profile: {
      claudeCode: {
        enabled: false,
        fableModel: "",
        haikuModel: "",
        model: "",
        opusModel: "",
        settingsFile: "~/.claude/settings.json",
        sonnetModel: "",
        smallFastModel: ""
      },
      codex: {
        cliMiddleware: true,
        codexCliPath: "",
        codexHome: "",
        configFormat: "separate_profile_files",
        configFile: "~/.codex/config.toml",
        enabled: false,
        model: "",
        providerId: "claude-code-router",
        providerName: "miwu",
        showAllSessions: false
      },
      enabled: true,
      profiles: [
        {
          agent: "claude-code",
          enabled: true,
          env: { ...CLAUDE_CODE_DEFAULT_ENV },
          fableModel: "",
          haikuModel: "",
          id: "default-claude-code",
          model: "",
          name: "Claude Code",
          opusModel: "",
          scope: "ccr",
          settingsFile: "~/.claude/settings.json",
          sonnetModel: "",
          smallFastModel: "",
          surface: "auto"
        },
        {
          agent: "codex",
          cliMiddleware: true,
          codexCliPath: "",
          codexHome: "",
          configFormat: "separate_profile_files",
          configFile: "~/.codex/config.toml",
          enabled: true,
          env: {},
          id: "default-codex",
          model: "",
          name: "Codex",
          providerId: "claude-code-router",
          providerName: "miwu",
          showAllSessions: false,
          scope: "ccr",
          surface: "auto"
        }
      ]
    },
    proxy: {
      upstream: {
        custom: {
          password: "",
          port: 7890,
          server: "",
          username: ""
        },
        mode: "system"
      }
    },
    providerPlugins: [],
    ...defaultOverviewSettings(),
    routerEndpoint: "http://127.0.0.1:3456",
    theme: "system",
    trayComponentVariants: DEFAULT_TRAY_COMPONENT_VARIANTS,
    trayText: normalizeTrayText(undefined),
    trayShowTokenRate: false,
    trayProgressTargetTokens: 100000,
    trayWidgets: DEFAULT_TRAY_WIDGETS,
    trayWindowModules: DEFAULT_TRAY_WINDOW_MODULES,
    toolHub: {
      searchMode: "auto",
      browserAutomation: false,
      enabled: false,
      llm: {
        apiKey: "",
        baseUrl: "https://api.openai.com/v1",
        model: ""
      },
      mcpServers: [],
      maxTools: 10,
      requestTimeoutMs: 60000
    },
    virtualModelProfiles: []
  };
}
