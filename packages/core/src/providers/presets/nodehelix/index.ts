import { defaultProviderAccountConfig, type ProviderPreset } from "@ccr/core/providers/presets/types";

export const nodeHelixProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["nodehelix", "node helix", "nodehelix.io"],
  defaultModels: [
    "deepseek-v4.1-flash",
    "deepseek-v4.1-flash-economy",
    "deepseek-v4-pro",
    "glm-5.4",
    "glm-5.3-flash",
    "glm-5.2",
    "deepseek-v4-flash"
  ],
  endpoints: [
    {
      baseUrl: "https://nodehelix.io/api/v1",
      protocols: ["anthropic_messages", "openai_chat_completions"]
    }
  ],
  id: "nodehelix",
  name: "NodeHelix",
  websiteUrl: "https://nodehelix.io"
};
