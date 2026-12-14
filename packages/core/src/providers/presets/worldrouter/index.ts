import { defaultProviderAccountConfig, type ProviderPreset } from "@ccr/core/providers/presets/types";

export const worldRouterProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["worldrouter", "world router", "worldrouter.ai"],
  endpoints: [
    {
      baseUrl: "https://inference-api.worldrouter.ai",
      label: "Anthropic / Gemini",
      protocols: ["anthropic_messages", "gemini_generate_content"]
    },
    {
      baseUrl: "https://inference-api.worldrouter.ai/v1",
      label: "OpenAI",
      protocols: ["openai_chat_completions", "openai_responses"]
    }
  ],
  id: "worldrouter",
  name: "WorldRouter",
  websiteUrl: "https://worldrouter.ai/"
};
