import { defaultProviderAccountConfig, type ProviderPreset } from "@miwu/core/providers/presets/types";

export const bailianProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["qwen", "dashscope", "bailian", "alibaba"],
  endpoints: [
    {
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      protocols: ["openai_chat_completions"]
    }
  ],
  probeEndpoints: [
    { baseUrl: "https://dashscope.aliyuncs.com/apps/anthropic", protocols: ["anthropic_messages"] },
    { baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", protocols: ["openai_responses"] }
  ],
  id: "bailian",
  name: "Alibaba Bailian",
  websiteUrl: "https://bailian.console.aliyun.com/"
};
