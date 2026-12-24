import type {
  AppConfig,
  AppInfo,
  AppUpdateStatus,
  GatewayStatus
} from "@ccr/core/contracts/app";
import { createDefaultAppConfig } from "@ccr/core/config/default-config";

export const fallbackInfo: AppInfo = {
  configDbFile: "Browser preview",
  configDir: "Browser preview",
  dataDir: "Browser preview",
  desktop: false,
  launchAtLoginSupported: /^Mac|^Win/i.test(navigator.platform),
  name: "Claude Code Router",
  platform: navigator.platform,
  requestLogsDbFile: "Browser preview",
  usageDbFile: "Browser preview",
  version: "0.1.0"
};

export const fallbackUpdateStatus: AppUpdateStatus = {
  canCheck: false,
  canDownload: false,
  canInstall: false,
  currentVersion: fallbackInfo.version,
  state: "idle",
  supported: false
};

export const fallbackConfig: AppConfig = createDefaultAppConfig({});

export const fallbackGatewayStatus: GatewayStatus = {
  coreEndpoint: "http://127.0.0.1:3457",
  endpoint: "http://127.0.0.1:3456",
  networkEndpoints: [],
  state: "stopped"
};
