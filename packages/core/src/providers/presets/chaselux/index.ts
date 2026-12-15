import { defaultProviderAccountConfig, type ProviderPreset } from "@ccr/core/providers/presets/types";

export const chaseLuxProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["chaselux", "chase lux", "追光api", "追光"],
  defaultModels: [
    "claude-opus-5",
    "claude-sonnet-5-5",
    "claude-fable-5-1",
    "gpt-6.3-astra",
    "gpt-6.1-sol",
    "gemini-4-neon",
    "gemini-3.1-pro",
    "grok-4.7",
    "deepseek-v4.1-flash",
    "glm-5.3",
    "kimi-k3-pro"
  ],
  endpoints: [
    {
      baseUrl: "https://chaselux.com/v1",
      label: "OpenAI",
      protocols: ["openai_chat_completions", "openai_responses"]
    },
    {
      baseUrl: "https://chaselux.com",
      label: "Anthropic / Gemini",
      protocols: ["anthropic_messages", "gemini_generate_content"]
    }
  ],
  id: "chaselux",
  name: "ChaseLux",
  websiteUrl: "https://chaselux.com/"
};
