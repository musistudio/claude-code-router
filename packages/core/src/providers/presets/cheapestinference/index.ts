import { defaultProviderAccountConfig, type ProviderPreset } from "@ccr/core/providers/presets/types";

export const cheapestinferenceProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["cheapestinference", "cheapest inference", "cheapestinference.com"],
  endpoints: [
    {
      baseUrl: "https://api.cheapestinference.com/v1",
      protocols: ["openai_chat_completions"],
      websiteUrl: "https://cheapestinference.com/docs"
    },
    {
      baseUrl: "https://api.cheapestinference.com/anthropic/v1",
      protocols: ["anthropic_messages"],
      websiteUrl: "https://cheapestinference.com/docs"
    }
  ],
  id: "cheapestinference",
  name: "Cheapestinference",
  websiteUrl: "https://cheapestinference.com/"
};
