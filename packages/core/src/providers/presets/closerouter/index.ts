import { defaultProviderAccountConfig, type ProviderPreset } from "@ccr/core/providers/presets/types";

export const closeRouterProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["closerouter", "close router"],
  endpoints: [
    {
      baseUrl: "https://api.closerouter.dev/v1",
      protocols: ["anthropic_messages", "openai_chat_completions", "openai_responses"]
    }
  ],
  id: "closerouter",
  name: "CloseRouter",
  websiteUrl: "https://closerouter.dev/"
};
