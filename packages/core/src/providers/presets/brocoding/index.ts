import { defaultProviderAccountConfig, type ProviderPreset } from "@ccr/core/providers/presets/types";

export const brocodingProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["brocoding", "brocod", "brocod.ing", "brocod ing"],
  defaultModels: [
    "claude-opus-5.5",
    "claude-sonnet-5.5",
    "claude-fable-5.2",
    "gpt-6.2-sol",
    "gemini-4-carbon",
    "deepseek-v4.1",
    "glm-5.3"
  ],
  endpoints: [
    {
      baseUrl: "https://brocod.ing",
      label: "Anthropic",
      protocols: ["anthropic_messages"]
    },
    {
      baseUrl: "https://brocod.ing/v1",
      label: "OpenAI",
      protocols: ["openai_responses", "openai_chat_completions"]
    }
  ],
  id: "brocoding",
  name: "Brocoding",
  websiteUrl: "https://brocod.ing/"
};
