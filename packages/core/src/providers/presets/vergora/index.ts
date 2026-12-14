import { defaultProviderAccountConfig, type ProviderPreset } from "@ccr/core/providers/presets/types";

export const vergoraProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["vergora", "vergora.ai"],
  endpoints: [
    {
      baseUrl: "https://api.vergora.ai/v1",
      protocols: ["anthropic_messages", "openai_chat_completions", "openai_responses"]
    }
  ],
  id: "vergora",
  name: "Vergora",
  websiteUrl: "https://vergora.ai/"
};
