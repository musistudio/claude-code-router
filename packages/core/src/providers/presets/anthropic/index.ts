import { defaultProviderAccountConfig, type ProviderPreset } from "@miwu/core/providers/presets/types";

export const anthropicProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["anthropic", "claude"],
  defaultModels: ["claude-sonnet-4-20250514"],
  endpoints: [
    {
      baseUrl: "https://api.anthropic.com",
      protocols: ["anthropic_messages"]
    }
  ],
  probeEndpoints: [
    { baseUrl: "https://api.anthropic.com/v1", protocols: ["openai_chat_completions"] }
  ],
  id: "anthropic",
  name: "Anthropic",
  officialApiKeyPatterns: [
    { flags: "i", source: "^sk-ant-[a-z0-9_-]+$" }
  ],
  websiteUrl: "https://www.anthropic.com/"
};
