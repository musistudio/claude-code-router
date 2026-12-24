import { defaultProviderAccountConfig, type ProviderPreset } from "@ccr/core/providers/presets/types";

export const ainestraProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["ainestra", "ainestra cloud", "ainestracloud"],
  endpoints: [
    {
      baseUrl: "https://api.ainestracloud.com/v1",
      protocols: [
        "anthropic_messages",
        "openai_chat_completions",
        "openai_responses",
        "gemini_generate_content"
      ]
    }
  ],
  id: "ainestra",
  name: "Ainestra Cloud",
  websiteUrl: "https://ainestracloud.com/"
};
