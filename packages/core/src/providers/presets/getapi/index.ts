import { defaultProviderAccountConfig, type ProviderPreset } from "@ccr/core/providers/presets/types";

export const getApiProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["getapi", "getapi.pro", "get-api"],
  endpoints: [
    {
      baseUrl: "https://api.getapi.pro/v1",
      protocols: ["anthropic_messages", "openai_chat_completions", "openai_responses"]
    }
  ],
  id: "getapi",
  name: "GetAPI",
  websiteUrl: "https://getapi.pro/"
};
