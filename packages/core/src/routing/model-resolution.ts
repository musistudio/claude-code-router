import type { AppConfig, GatewayProviderConfig } from "@miwu/core/contracts/app";
import { modelRegistryForConfig } from "@miwu/core/routing/model-registry";

export function resolveConfiguredProviderModelSelector(
  value: string | undefined,
  config: AppConfig
): { model: string; provider: GatewayProviderConfig } | undefined {
  return modelRegistryForConfig(config).resolveProviderModel(value);
}

export function resolveUniqueConfiguredProviderModelSelector(
  value: string | undefined,
  config: AppConfig
): { model: string; provider: GatewayProviderConfig } | undefined {
  return modelRegistryForConfig(config).resolveUniqueProviderModel(value);
}
