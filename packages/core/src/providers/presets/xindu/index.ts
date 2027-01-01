import { defaultProviderAccountConfig, type ProviderPreset } from "@ccr/core/providers/presets/types";

export const xinduProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["xindu", "星渡"],
  endpoints: [
    {
      baseUrl: "https://xindu.xyz/v1",
      protocols: ["openai_responses", "openai_chat_completions"]
    }
  ],
  id: "xindu",
  name: "Xindu",
  requiresApiKey: true,
  websiteUrl: "https://xindu.xyz"
};
