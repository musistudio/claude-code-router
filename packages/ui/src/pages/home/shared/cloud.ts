import type { AppConfig } from "@miwu/core/contracts/app";
import type { CloudDashboard, CloudRequest, CloudResult } from "@miwu/core/contracts/cloud";
import { useResolvedAppLanguage } from "./i18n";

export type CloudRun = (request: CloudRequest) => Promise<CloudResult>;
export type CloudPanelProps = {
  state: CloudDashboard;
  uid: string;
  run: CloudRun;
  busy: boolean;
  config: AppConfig;
  dirty: boolean;
};

export function useCloudLabel() {
  const lang = useResolvedAppLanguage();
  return (zh: string, en: string) => lang === "zh" ? zh : en;
}

export function cloudProvider(config: AppConfig) {
  const provider = config.Providers.find(p => p.name.toLowerCase() === "miwu-cloud");
  return { provider, keyId: provider?.api_key?.match(/^rk_(\d+)\./)?.[1] };
}

// Preserve the precision of metered prices, including fractions of a cent.
export function formatCloudAmount(value: string) {
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) return value;
  const [integer, decimals = ""] = value.split(".");
  const fraction = decimals.replace(/0+$/, "").padEnd(2, "0");
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + fraction;
}
